using FMMatchLens.Plugin.Persistence;
using FMMatchLens.Plugin.Persistence.Queries;
using FMMatchLens.Plugin.Persistence.Indexing;
using FMMatchLens.Plugin.Diagnostics;
using FMMatchLens.Plugin.Domain;
using FMMatchLens.Contracts;
using System.Diagnostics;

namespace FMMatchLens.Plugin.Services;

internal delegate bool EnqueueScoutingCapture(IReadOnlyDictionary<uint, int>? personIndices,
    Action<Dictionary<uint, PlayerScouting>?> completed, bool prioritize);

/// <summary>
/// Owns the single supported append-only archive writer and reader.
/// Complete chunks remain readable after an abnormal shutdown.
/// </summary>
internal sealed partial class MatchArchiveStore : IDisposable
{
    private readonly object _gate = new();
    private readonly string _directory;
    private readonly ArchiveWriteOptions _options;
    private readonly EnqueueScoutingCapture? _captureScouting;
    private ArchiveDatabaseHost? _databaseHost;
    private Queries.ArchiveCatalog? _catalog;
    private MatchArchiveStore? _parentStore;
    internal Queries.ArchiveCatalog Catalog => LazyInitializer.EnsureInitialized(ref _catalog, () => new Queries.ArchiveCatalog(this));
    internal ArchiveDatabase? Database => _databaseHost?.Database;
    internal object DatabaseStatus => _databaseHost?.Status ?? new { enabled = false };
    internal IReadOnlyDictionary<string, FMMatchLens.Plugin.Diagnostics.StartupCheck>? DatabaseStartupDetails => _databaseHost?.StartupDetails;
    internal FMMatchLens.Plugin.Diagnostics.StartupCheck DatabaseStartupStatus => _databaseHost?.StartupStatus
        ?? new(FMMatchLens.Plugin.Diagnostics.StartupStatus.Skipped, FMMatchLens.Plugin.Diagnostics.StartupReason.DatabaseDisabled);
    internal void StartDatabase() => _databaseHost?.Start();
    private bool _ownsDatabase;
    private readonly Dictionary<string, CachedArchiveSummary> _summaryCache = new(StringComparer.OrdinalIgnoreCase);
    private ArchiveWriter? _archiveWriter;
    private long _archiveGeneration;
    private string? _currentMatchId;
    private string? _currentPath;
    private string? _currentHomeName;
    private string? _currentAwayName;
    private string? _currentMatchDate;
    private int _currentHomeGoals;
    private int _currentAwayGoals;
    private uint? _currentCompetitionUid;
    private string? _currentCompetitionName;
    private int _firstTick = -1, _lastTick = -1;
    private long _missingTicks;
    private bool _retainArchiveNotice = true;

    public MatchArchiveStore(string directory, ArchiveWriteOptions? options = null, bool enableSqliteDatabase = false,
        EnqueueScoutingCapture? captureScouting = null)
    {
        _directory = directory;
        _options = options ?? ArchiveWriteOptions.Default;
        _captureScouting = captureScouting;
        Directory.CreateDirectory(_directory);
        if (enableSqliteDatabase)
        {
            _databaseHost = new ArchiveDatabaseHost(directory);
            _ownsDatabase = true;
        }
        ArchiveDiagnostics.Debug($"Match archives will be stored in {_directory}.");
    }

    public string DirectoryPath => _directory;
    internal string? LastCompletedPath { get; private set; }
    internal ArchivePerformanceSnapshot? LastArchivePerformance { get; private set; }

    internal MatchArchiveStore CreateBackgroundMatchStore() => new(_directory, _options, captureScouting: _captureScouting)
        { _retainArchiveNotice = false, _databaseHost = _databaseHost, _parentStore = this };

    internal MatchArchiveStore CreateMode1MatchStore() => new(_directory, _options, captureScouting: _captureScouting)
        { _retainArchiveNotice = false, _databaseHost = _databaseHost, _parentStore = this };

    internal void DiscardCurrent()
    {
        lock (_gate)
        {
            var path = _currentPath;
            CloseWriterLocked();
            LastCompletedPath = null;
            if (path is not null && File.Exists(path)) File.Delete(path);
        }
    }

    public void Begin(string matchId, long startedUnixMilliseconds)
    {
        lock (_gate)
        {
            CloseIncompleteLocked();
            _archiveGeneration++;
            LastCompletedPath = null;
            LastArchivePerformance = null;
            try
            {
                var path = GetAvailablePath(GetPath(matchId));
                Directory.CreateDirectory(Path.GetDirectoryName(path)!);
                _archiveWriter = new ArchiveWriter(path, matchId, startedUnixMilliseconds, _options,
                    collectEvents: _databaseHost is not null);
                _currentMatchId = matchId;
                _currentPath = path;
                _currentHomeName = null;
                _currentAwayName = null;
                _currentMatchDate = null;
                _currentHomeGoals = 0;
                _currentAwayGoals = 0;
                _currentCompetitionUid = null;
                _currentCompetitionName = null;
                _firstTick = _lastTick = -1; _missingTicks = 0;
                ArchiveDiagnostics.Debug($"GAME_MATCH archive opened: {path}.");
            }
            catch (Exception ex)
            {
                CloseWriterLocked();
                ArchiveDiagnostics.Warning($"Unable to open GAME_MATCH archive: {ex.Message}");
            }
        }
    }

    public void Append(RealtimeTickFrame frame)
    {
        lock (_gate)
        {
            if (_archiveWriter is null || frame.MatchId != _currentMatchId) return;
            _archiveWriter.Append(frame);
            if (PluginLogger.IsDebugEnabled)
            {
                if (_firstTick < 0) { _firstTick = frame.Tick; _missingTicks += Math.Max(0, frame.Tick - 1); }
                else if (frame.Tick > _lastTick + 1) _missingTicks += (long)frame.Tick - _lastTick - 1;
                _lastTick = Math.Max(_lastTick, frame.Tick);
            }
            _currentHomeGoals = frame.Home.Goals;
            _currentAwayGoals = frame.Away.Goals;
        }
    }

    public void WriteMetadata(RealtimeMatchMetadata metadata)
    {
        lock (_gate)
        {
            if (_archiveWriter is null || metadata.MatchId != _currentMatchId) return;
            if (!string.IsNullOrWhiteSpace(metadata.Home.Name) && metadata.Home.Name != "Home")
                _currentHomeName = metadata.Home.Name;
            if (!string.IsNullOrWhiteSpace(metadata.Away.Name) && metadata.Away.Name != "Away")
                _currentAwayName = metadata.Away.Name;
            if (!string.IsNullOrWhiteSpace(metadata.MatchDate))
                _currentMatchDate = metadata.MatchDate;
            _currentCompetitionUid = metadata.Competition?.Uid ?? _currentCompetitionUid;
            _currentCompetitionName = metadata.Competition?.Name ?? _currentCompetitionName;
            _archiveWriter.WriteMetadata(metadata);
        }
    }

    internal bool CanCaptureScouting => _captureScouting is not null;

    internal bool TryQueueScouting(IReadOnlyDictionary<uint, int> personIndices,
        Action<Dictionary<uint, PlayerScouting>?> completed, bool prioritize) =>
        _captureScouting?.Invoke(personIndices, completed, prioritize) == true;

    public void Complete(string matchId,
        Action<Action<Dictionary<uint, PlayerScouting>?>>? collectScouting = null,
        Action<string>? onCompleted = null)
    {
        lock (_gate)
        {
            if (_archiveWriter is null || matchId != _currentMatchId) return;
            var finalizeStarted = PluginLogger.IsDebugEnabled ? Stopwatch.GetTimestamp() : 0;
            var endedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            var generation = _archiveGeneration;
            var deferEndRecord = collectScouting is not null;
            var path = _currentPath ?? GetPath(matchId);
            var homeName = _currentHomeName;
            var awayName = _currentAwayName;
            var matchDate = _currentMatchDate;
            var homeGoals = _currentHomeGoals;
            var awayGoals = _currentAwayGoals;
            var competitionUid = _currentCompetitionUid;
            var competitionName = _currentCompetitionName;
            var firstTick = _firstTick; var lastTick = _lastTick; var missingTicks = _missingTicks;
            IReadOnlyList<LogicalMomentumEvent>? events = null;
            try
            {
                _archiveWriter.Complete(endedAt, deferEndRecord);
                events = _archiveWriter.CompletedEvents;
            }
            catch (Exception ex)
            {
                ArchiveDiagnostics.Warning($"Unable to finalize GAME_MATCH archive {path}: {ex.Message}");
                return;
            }
            finally
            {
                CloseWriterLocked();
            }

            var archivePerformance = LastArchivePerformance;
            var finalizeMs = finalizeStarted == 0 ? (double?)null :
                (Stopwatch.GetTimestamp() - finalizeStarted) * 1000d / Stopwatch.Frequency;
            if (collectScouting is null) FinishArchive(null);
            else collectScouting(FinishArchive);

            void FinishArchive(Dictionary<uint, PlayerScouting>? players)
            {
                if (deferEndRecord)
                {
                    byte[]? scouting = null;
                    try { scouting = ArchivePlayerScouting.Encode(players); }
                    catch (Exception ex)
                    {
                        ArchiveDiagnostics.Warning($"Unable to encode player metadata for {path}: {ex.Message}");
                    }
                    try { ArchiveWriter.AppendCompletion(path, endedAt, scouting); }
                    catch (Exception ex)
                    {
                        ArchiveDiagnostics.Warning($"Unable to finalize GAME_MATCH archive {path}: {ex.Message}");
                        return;
                    }
                }

                var finalPath = TrySetFinalFileName(path, matchId, matchDate, homeName, awayName, homeGoals, awayGoals,
                    competitionUid, competitionName);
                lock (_gate)
                {
                    if (generation == _archiveGeneration) LastCompletedPath = finalPath;
                }
                var info = new FileInfo(finalPath);
                (_parentStore ?? this)._catalog?.Invalidate();
                Database?.Notify(finalPath, events is null ? null : new ArchiveEventSnapshot(info.Length, info.LastWriteTimeUtc.Ticks, events));
                if (_retainArchiveNotice) ArchiveDiagnostics.Info($"GAME_MATCH archive saved: path={finalPath}.");
                try
                {
                    if (finalizeMs.HasValue)
                        WriteCaptureStatus(finalPath, firstTick >= 0 && firstTick <= 1 && missingTicks == 0, true,
                            firstTick, lastTick, missingTicks, competitionUid, competitionName, finalizeMs, archivePerformance);
                    onCompleted?.Invoke(finalPath);
                }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
                {
                    ArchiveDiagnostics.Warning($"Unable to write capture diagnostics: {finalPath}: {ex.Message}");
                }
            }
        }
    }

    public void CloseIncomplete(string matchId)
    {
        lock (_gate)
        {
            if (matchId == _currentMatchId) CloseIncompleteLocked();
        }
    }

    public MatchArchivePage List(int page, int pageSize)
    {
        if (Database is { } database)
        {
            var result = database.Query(new LibraryQuery(Sort: "startedAt", Page: page, PageSize: Math.Clamp(pageSize, 1, 50)));
            return new MatchArchivePage(result.Items, result.Page, Math.Clamp(pageSize, 1, 50), result.TotalCount, result.PageCount);
        }
        lock (_gate)
        {
            var result = new List<MatchArchiveSummary>();
            var existingPaths = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var path in EnumerateArchivePaths())
            {
                existingPaths.Add(path);
                try
                {
                    var info = new FileInfo(path);
                    if (_summaryCache.TryGetValue(path, out var cached) &&
                        cached.Length == info.Length &&
                        cached.LastWriteTimeUtc == info.LastWriteTimeUtc)
                    {
                        result.Add(cached.Summary);
                        continue;
                    }
                    if (!ArchiveReader.TryScan(path, 0, null, 1, 0, materialize: false, out var scan)) continue;
                    var summary = WithLocation(scan.Summary, path);
                    result.Add(summary);
                    _summaryCache[path] = new CachedArchiveSummary(info.Length, info.LastWriteTimeUtc, summary);
                }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
                { ArchiveDiagnostics.Warning($"Unable to list archive {path}: {ex.Message}"); }
            }
            foreach (var stalePath in _summaryCache.Keys.Where(path => !existingPaths.Contains(path)).ToArray())
                _summaryCache.Remove(stalePath);
            pageSize = Math.Clamp(pageSize, 1, 50);
            var ordered = result.OrderByDescending(item => item.StartedUnixMilliseconds).ToArray();
            var pageCount = Math.Max(1, (int)Math.Ceiling(ordered.Length / (double)pageSize));
            page = Math.Clamp(page, 0, pageCount - 1);
            var items = ordered.Skip(page * pageSize).Take(pageSize).ToArray();
            return new MatchArchivePage(items, page, pageSize, ordered.Length, pageCount);
        }
    }

    public FileStream? OpenArchiveFile(string matchId)
    {
        if (!IsSafeMatchId(matchId)) return null;
        string path;
        lock (_gate) path = FindPath(matchId);
        try
        {
            // Resolve through the same archive IDs as frame queries. Never accept a client path.
            return new FileStream(path, FileMode.Open, FileAccess.Read,
                FileShare.ReadWrite | FileShare.Delete, 64 * 1024,
                FileOptions.Asynchronous | FileOptions.SequentialScan);
        }
        catch (FileNotFoundException) { return null; }
        catch (DirectoryNotFoundException) { return null; }
    }

    // Used only by the library preview when SQLite is disabled. Replay downloads
    // the original archive through OpenArchiveFile and is decoded in the browser.
    public bool TryReadPreview(string matchId, out object preview)
    {
        preview = default!;
        if (!IsSafeMatchId(matchId)) return false;
        string path;
        lock (_gate) path = FindPath(matchId);
        if (!ArchiveReader.TryScan(path, 0, null, 1, 0, false, out var scan)) return false;
        if (scan.Summary.LastTick >= 0 &&
            !ArchiveReader.TryScan(path, scan.Summary.LastTick, null, 1, 1, true, out scan)) return false;
        // No wire rating inputs or historical frame pages are needed for a preview.
        preview = new { metadata = scan.Metadata, frames = scan.Frames };
        return true;
    }

    public void Dispose()
    {
        lock (_gate)
        {
            CloseIncompleteLocked();
        }
        _catalog?.Dispose();
        if (_ownsDatabase) { _databaseHost?.Dispose(); _ownsDatabase = false; }
    }

    private string GetPath(string matchId) => Path.Combine(_directory, ".pending", $"{matchId}.fmlens");

    private string FindPath(string matchId)
    {
        // A compact picker may still hold a file-based ID obtained before database publication.
        if (Database is { } database && ArchiveReference.TryParse(matchId, out _))
            return database.FindPath(matchId) ?? GetPath(matchId);
        foreach (var cached in _summaryCache)
            if (cached.Value.Summary.MatchId == matchId && File.Exists(cached.Key)) return cached.Key;

        foreach (var path in EnumerateArchivePaths()
                     .OrderByDescending(File.GetLastWriteTimeUtc))
        {
            try
            {
                using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
                if (ArchiveReader.ReadHeader(stream).MatchId == matchId) return path;
            }
            catch (Exception ex) when (ex is InvalidDataException or EndOfStreamException or IOException or OverflowException)
            {
                // Ignore unrelated or incomplete archives while resolving by the embedded match id.
            }
        }

        return GetPath(matchId);
    }

    private string TrySetFinalFileName(
        string path,
        string matchId,
        string? matchDate,
        string? homeName,
        string? awayName,
        int homeGoals,
        int awayGoals,
        uint? competitionUid,
        string? competitionName)
    {
        try
        {
            var fileName = string.IsNullOrWhiteSpace(homeName) || string.IsNullOrWhiteSpace(awayName)
                ? $"{matchId}.fmlens"
                : string.IsNullOrWhiteSpace(matchDate)
                ? $"{matchId}-{SafeFileNamePart(homeName)}-vs-{SafeFileNamePart(awayName)}.fmlens"
                : $"{SafeFileNamePart(matchDate)}-{SafeFileNamePart(homeName)}-vs-{SafeFileNamePart(awayName)}-{homeGoals}-{awayGoals}.fmlens";
            var folder = Path.Combine(_directory, CompetitionArchiveNames.GetFolder(competitionUid, competitionName));
            Directory.CreateDirectory(folder);
            var renamedPath = Path.Combine(folder, fileName);
            if (string.Equals(path, renamedPath, StringComparison.OrdinalIgnoreCase)) return path;
            lock (ArchiveMoveGate)
            {
                renamedPath = GetAvailablePath(renamedPath);
                File.Move(path, renamedPath);
            }
            return renamedPath;
        }
        catch (Exception ex)
        {
            ArchiveDiagnostics.Warning($"Unable to append team names to archive {Path.GetFileName(path)}: {ex.Message}");
            return path;
        }
    }

    private static string SafeFileNamePart(string value)
    {
        var invalid = Path.GetInvalidFileNameChars();
        var sanitized = new string(value.Trim().Select(character =>
            invalid.Contains(character) || char.IsControl(character) ? '_' : character).ToArray());
        sanitized = string.Join(' ', sanitized.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries)).Trim('.', ' ');
        if (sanitized.Length > 48) sanitized = sanitized[..48].TrimEnd('.', ' ');
        return string.IsNullOrWhiteSpace(sanitized) ? "Unknown" : sanitized;
    }

    private static string GetAvailablePath(string path)
    {
        if (!File.Exists(path) && !File.Exists(path + ".capture.json")) return path;

        var directory = Path.GetDirectoryName(path) ?? string.Empty;
        var stem = Path.GetFileNameWithoutExtension(path);
        var extension = Path.GetExtension(path);
        for (var suffix = 1; ; suffix++)
        {
            var candidate = Path.Combine(directory, $"{stem}_{suffix}{extension}");
            if (!File.Exists(candidate) && !File.Exists(candidate + ".capture.json")) return candidate;
        }
    }

    private static bool IsSafeMatchId(string matchId) =>
        matchId.Length is > 0 and <= 80 && matchId.All(character => char.IsLetterOrDigit(character) || character is '-' or '_');

    private void CloseWriterLocked()
    {
        if (_archiveWriter is { } writer)
        {
            writer.Dispose();
            if (PluginLogger.IsDebugEnabled) LastArchivePerformance = writer.GetPerformance();
        }
        _archiveWriter = null;
        _currentMatchId = null;
        _currentPath = null;
        _currentHomeName = null;
        _currentAwayName = null;
        _currentMatchDate = null;
        _currentHomeGoals = 0;
        _currentAwayGoals = 0;
        _currentCompetitionUid = null;
        _currentCompetitionName = null;
    }
}

internal sealed record MatchArchiveSummary(
    string MatchId,
    string FileName,
    long StartedUnixMilliseconds,
    long? EndedUnixMilliseconds,
    bool Ended,
    int FrameCount,
    int FirstTick,
    int LastTick,
    string? HomeName,
    string? AwayName,
    string? MatchDate,
    int HomeGoals,
    int AwayGoals,
    bool? HomeManagerIsHumanControlled,
    bool? AwayManagerIsHumanControlled,
    ArchivePlayerResult? PlayerResult,
    long FileSizeBytes,
    uint? CompetitionUid,
    string? CompetitionName,
    string? CompetitionLogoPath,
    uint? CompetitionPrimaryColour,
    uint? CompetitionSecondaryColour,
    uint? CompetitionTertiaryColour)
{
    public string? StageName { get; init; }
    public string? RoundName { get; init; }
    public string? LegName { get; init; }
    public string? RelativePath { get; init; }
    public string? CompetitionFolder { get; init; }
    public uint? HomeClubUid { get; init; }
    public uint? AwayClubUid { get; init; }
    public long? ArchiveId { get; init; }
    public long? DuplicateGroupId { get; init; }
    public uint? HomeTeamUid { get; init; }
    public uint? AwayTeamUid { get; init; }
    public bool Favorite { get; init; }
    public long? LastViewedAt { get; init; }
}

internal enum ArchivePlayerResult
{
    Win,
    Draw,
    Loss
}

internal sealed record MatchArchivePage(
    IReadOnlyList<MatchArchiveSummary> Items,
    int Page,
    int PageSize,
    int TotalCount,
    int PageCount);

internal readonly record struct CachedArchiveSummary(
    long Length,
    DateTime LastWriteTimeUtc,
    MatchArchiveSummary Summary);
