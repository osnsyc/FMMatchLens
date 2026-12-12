using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using FMMatchLens.Contracts;
using FMMatchLens.Plugin.Persistence;
using FMMatchLens.Plugin.Services;

namespace FMMatchLens.Plugin.Queries;

/// <summary>Shared, lazily populated directory. Never acquire the writer lock during filesystem or DB work.</summary>
internal sealed partial class ArchiveCatalog : IDisposable
{
    private readonly MatchArchiveStore _store;
    private readonly string _root;
    private readonly SemaphoreSlim _scan = new(1);
    private readonly SemaphoreSlim _reads = new(2);
    private readonly Timer _timer;
    private volatile bool _closed;
    private int _dirty = 1;
    private volatile Snapshot _current = new(0, null, new(), 0, null);
    internal ArchiveDatabase? Database => _store.Database;
    internal object DatabaseStatus => _store.DatabaseStatus;
    internal (long Catalog, long Index, string? Preferences) Notification =>
        (Revision, Database?.Index.Revision ?? 0, Database?.PreferenceRevision);
    internal sealed record Entry(ArchiveItem Item, string Path, long Modified, string Season, string Search);
    internal sealed record Snapshot(long Revision, ArchiveDatabase? Database, Dictionary<string, Entry> Rows, long IndexRevision, string? Preferences);
    public long Revision => _current.Revision;

    public ArchiveCatalog(MatchArchiveStore store)
    {
        _store = store;
        _root = Path.TrimEndingDirectorySeparator(Path.GetFullPath(store.DirectoryPath));
        _timer = new Timer(async _ =>
        {
            if (Revision == 0 || _closed || _scan.CurrentCount == 0) return;
            Invalidate();
            try { await Get(default); }
            catch (Exception) { Invalidate(); }
        }, null, 30_000, 30_000);
    }

    public void Invalidate() => Interlocked.Exchange(ref _dirty, 1);
    public void Dispose() { _closed = true; _timer.Dispose(); }

    internal async Task<Snapshot> Get(CancellationToken ct)
    {
        await _scan.WaitAsync(ct).ConfigureAwait(false);
        try
        {
            if (_closed) throw new LensReadException(ReadFailure.Unavailable);
            if (Interlocked.Exchange(ref _dirty, 0) == 0 && _current.Database == Database
                && _current.IndexRevision == (Database?.Index.Revision ?? 0)
                && _current.Preferences == Database?.PreferenceRevision) return _current;
            return _current = await Task.Run(() => Build(ct), ct).ConfigureAwait(false);
        }
        catch { Invalidate(); throw; }
        finally { _scan.Release(); }
    }

    // A successful PATCH changes only known rows. Avoid directory I/O on the next list query.
    internal async Task ApplyPreferences(Snapshot source, Persistence.Queries.LibraryPreferences changes, string revision)
    {
        await _scan.WaitAsync().ConfigureAwait(false);
        try
        {
            if (_current != source) return;
            var rows = new Dictionary<string, Entry>(source.Rows);
            foreach (var (id, entry) in source.Rows)
            {
                var item = entry.Item;
                if (item.DatabaseRef is not { } key) continue;
                if (changes.Favorites.TryGetValue(key, out var favorite)) item = item with { Favorite = favorite };
                if (changes.Viewed.TryGetValue(key, out var time)) item = item with { LastViewedAt = Math.Max(time, item.LastViewedAt ?? 0) };
                if (item != entry.Item) rows[id] = entry with { Item = item };
            }
            _current = source with { Rows = rows, Revision = source.Revision + 1, Preferences = revision };
        }
        finally { _scan.Release(); }
    }

    private Snapshot Build(CancellationToken ct)
    {
        var db = _store.Database;
        var indexRevision = db?.Index.Revision ?? 0;
        var preferences = db?.PreferenceRevision;
        Dictionary<string, (MatchArchiveSummary Summary, long Modified, string Search)>? index = null;
        try { index = db?.Catalog(); }
        catch (Exception e) when (e is Microsoft.Data.Sqlite.SqliteException or IOException or InvalidOperationException)
        { db = null; }
        var rows = new Dictionary<string, Entry>();
        var known = _current.Rows.Values.ToDictionary(x => x.Path);
        if (Directory.Exists(_root))
        foreach (var path in Directory.EnumerateFiles(_root, "*.fmlens", new EnumerationOptions {
            RecurseSubdirectories = true, AttributesToSkip = FileAttributes.ReparsePoint, IgnoreInaccessible = true }))
        {
            ct.ThrowIfCancellationRequested();
            if (_closed) throw new LensReadException(ReadFailure.Unavailable);
            var relative = Path.GetRelativePath(_root, path).Replace(Path.DirectorySeparatorChar, '/');
            if (relative.StartsWith(".pending/", StringComparison.OrdinalIgnoreCase)) continue;
            try
            {
                var info = new FileInfo(path);
                long modified = info.LastWriteTimeUtc.Ticks, length = info.Length;
                known.TryGetValue(path, out var old);
                if (old?.Modified != modified || old.Item.FileSizeBytes != length) old = null;
                MatchArchiveSummary s;
                string legacy, search;
                if (index != null && index.TryGetValue(relative, out var row)
                    && row.Modified == modified && row.Summary.FileSizeBytes == length)
                {
                    s = row.Summary;
                    search = row.Search;
                    if (old != null) legacy = old.Item.LegacyRef;
                    else
                    {
                        using var stream = File.OpenRead(path);
                        legacy = ArchiveReader.ReadHeader(stream).MatchId;
                    }
                }
                else
                {
                    if (old != null && old.Item.DatabaseRef == null) { rows.Add(old.Item.Id, old); continue; }
                    if (!ArchiveReader.TryScan(path, 0, null, 1, 0, false, out var scan) || !scan.Summary.Ended) continue;
                    s = scan.Summary;
                    legacy = s.MatchId;
                    search = string.Join(" ", scan.Metadata?.Players.Select(x => x.DisplayName) ?? Array.Empty<string>());
                }
                var id = "a-" + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(
                    relative + "\n" + s.StartedUnixMilliseconds.ToString(CultureInfo.InvariantCulture))))[..32].ToLowerInvariant();
                var item = Project(id, legacy, s);
                var season = "¡ª";
                if (DateTime.TryParseExact(s.MatchDate?.Split('T')[0], "yyyy-MM-dd", CultureInfo.InvariantCulture,
                    DateTimeStyles.None, out var date))
                {
                    var year = date.Month >= 7 ? date.Year : date.Year - 1;
                    season = $"{year}/{(year + 1) % 100:00}";
                }
                rows.Add(id, new(item, path, modified, season, DatabaseSearchText.Normalize(
                    $"{search} {s.FileName} {s.HomeName} {s.AwayName} {s.CompetitionName} {s.MatchDate} {s.StageName} {s.RoundName}")));
            }
            catch (Exception e) when (e is IOException or InvalidDataException or UnauthorizedAccessException or ArgumentException or OverflowException)
            { /* One damaged file must not hide other matches. */ }
        }
        if (db == _current.Database && Revision > 0 && rows.Count == known.Count
            && rows.Values.All(r => known.TryGetValue(r.Path, out var old) && old == r)) return _current with { IndexRevision = indexRevision, Preferences = preferences };
        return new(Revision + 1, db, rows, indexRevision, preferences);
    }

    private static ArchiveItem Project(string id, string legacy, MatchArchiveSummary s)
    {
        var home = s.HomeClubUid ?? s.HomeTeamUid;
        var away = s.AwayClubUid ?? s.AwayTeamUid;
        static string? Logo(string entity, uint? uid) => uid is > 0 ? $"/api/v1/assets/{entity}/{uid}/logo" : null;
        return new(id, legacy, s.ArchiveId.HasValue ? s.MatchId : null, s.FileName, s.StartedUnixMilliseconds,
            s.EndedUnixMilliseconds, s.FrameCount, s.FirstTick, s.LastTick, s.HomeName, s.AwayName, s.MatchDate,
            s.HomeGoals, s.AwayGoals, s.HomeManagerIsHumanControlled, s.AwayManagerIsHumanControlled,
            s.PlayerResult?.ToString().ToLowerInvariant(), s.FileSizeBytes, s.CompetitionUid, s.CompetitionName,
            s.StageName, s.RoundName, s.LegName, home, away, s.DuplicateGroupId, s.Favorite, s.LastViewedAt,
            Logo("club", home), Logo("club", away), Logo("comp", s.CompetitionUid));
    }

    public async Task<ArchiveList> List(ArchiveFilter filter, CancellationToken ct, HashSet<string>? localIds = null, Snapshot? source = null)
    {
        if (filter.Page < 0 || filter.PageSize is < 1 or > 200 || filter.Search.Length > 256
            || filter.Scope is not ("all" or "mine" or "recent" or "favorites")
            || filter.Sort is not ("startedAt" or "matchDate" or "competitionName" or "homeName" or "awayName" or "goals" or "fileSizeBytes"))
            throw new ArgumentException(nameof(filter));
        var snapshot = source ?? await Get(ct).ConfigureAwait(false);
        return await Task.Run(() => Filter(snapshot, filter, localIds), ct).ConfigureAwait(false);
    }

    private static ArchiveList Filter(Snapshot snapshot, ArchiveFilter q, HashSet<string>? ids)
    {
        var all = snapshot.Rows.Values;
        var scope = all.Where(x => (q.Season == "all" || q.Season == x.Season) && (q.Scope switch
        {
            "mine" => x.Item.HomeManagerIsHumanControlled == true || x.Item.AwayManagerIsHumanControlled == true || x.Item.PlayerResult != null,
            "recent" => x.Item.LastViewedAt != null || ids?.Contains(x.Item.Id) == true || ids?.Contains(x.Item.LegacyRef) == true || (x.Item.DatabaseRef != null && ids?.Contains(x.Item.DatabaseRef) == true),
            "favorites" => x.Item.Favorite || ids?.Contains(x.Item.Id) == true || ids?.Contains(x.Item.LegacyRef) == true || (x.Item.DatabaseRef != null && ids?.Contains(x.Item.DatabaseRef) == true),
            _ => true
        })).ToArray();
        var terms = DatabaseSearchText.Normalize(q.Search).Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries);
        var matches = scope.Where(x => (!q.CompetitionUid.HasValue || q.CompetitionUid == (x.Item.CompetitionUid ?? 0))
            && (q.From == "" || string.CompareOrdinal(x.Item.MatchDate, q.From) >= 0)
            && (q.To == "" || x.Item.MatchDate != null && string.CompareOrdinal(x.Item.MatchDate.Split('T')[0], q.To) <= 0)
            && terms.All(t => x.Search.Contains(t, StringComparison.Ordinal))).Select(x => x.Item).ToArray();
        object? Key(ArchiveItem a) => q.Sort switch
        {
            "startedAt" => a.StartedUnixMilliseconds, "competitionName" => a.CompetitionName,
            "homeName" => a.HomeName, "awayName" => a.AwayName, "goals" => a.HomeGoals + a.AwayGoals,
            "fileSizeBytes" => a.FileSizeBytes, _ => a.MatchDate
        };
        var count = Math.Max(1, (matches.Length + q.PageSize - 1) / q.PageSize);
        var page = Math.Min(q.Page, count - 1);
        var items = (q.Desc ? matches.OrderByDescending(Key) : matches.OrderBy(Key))
            .ThenByDescending(a => a.StartedUnixMilliseconds).ThenBy(a => a.Id, StringComparer.Ordinal)
            .Skip(page * q.PageSize).Take(q.PageSize).ToArray();
        var competitions = scope.GroupBy(x => x.Item.CompetitionUid ?? 0)
            .Select(g => new ArchiveCompetition(g.Key, g.First().Item.CompetitionName ?? "¡ª", g.Count())).OrderBy(x => x.Name);
        return new(snapshot.Revision, snapshot.Database != null, Array.AsReadOnly(items), page, q.PageSize, count,
            matches.Length, all.Count, scope.Length, all.Sum(x => x.Item.FileSizeBytes), Array.AsReadOnly(competitions.ToArray()),
            Array.AsReadOnly(all.Select(x => x.Season).Distinct().OrderByDescending(x => x).ToArray()));
    }
}
