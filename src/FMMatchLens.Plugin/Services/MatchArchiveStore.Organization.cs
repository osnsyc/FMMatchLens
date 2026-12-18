using FMMatchLens.Plugin.Diagnostics;

namespace FMMatchLens.Plugin.Services;

internal static class CompetitionArchiveNames
{
    // Use the name read from the game's competition object, including custom
    // competitions and localized names. UID is only a fallback for absent names.
    public static string GetFolder(uint? uid, string? name)
    {
        var canonical = name;
        if (string.IsNullOrWhiteSpace(canonical)) canonical = uid.HasValue ? $"Competition {uid}" : "Unknown Competition";
        var invalid = Path.GetInvalidFileNameChars();
        var safe = new string(canonical.Select(c => invalid.Contains(c) || c is '/' or '\\' || char.IsControl(c) ? '_' : c).ToArray());
        safe = string.Join(' ', safe.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries)).Trim('.', ' ');
        if (safe.Length > 64) safe = safe[..64].TrimEnd('.', ' ');
        if (string.IsNullOrEmpty(safe)) return "Unknown Competition";
        var stem = safe.Split('.')[0];
        if (System.Text.RegularExpressions.Regex.IsMatch(stem, "^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$", System.Text.RegularExpressions.RegexOptions.IgnoreCase)) safe = "_" + safe;
        return safe;
    }
}

internal sealed partial class MatchArchiveStore
{
    private static readonly object ArchiveMoveGate = new();

    internal void RecoverPendingCompletions()
    {
        var directory = Path.Combine(_directory, ".pending");
        if (!Directory.Exists(directory) || (File.GetAttributes(directory) & FileAttributes.ReparsePoint) != 0) return;
        foreach (var path in Directory.EnumerateFiles(directory, "*.fmlens"))
        {
            try
            {
                if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0 ||
                    !ArchiveReader.TryScan(path, 0, null, 1, 0, false, out var scan) ||
                    scan.Summary.FrameCount == 0 || scan.CompletionOffset is not { } endOfRecords)
                    continue;
                var summary = scan.Summary;
                if (!summary.Ended)
                {
                    var lastWrite = new DateTimeOffset(File.GetLastWriteTimeUtc(path)).ToUnixTimeMilliseconds();
                    ArchiveWriter.AppendCompletion(path, lastWrite, null, endOfRecords, summary.FileSizeBytes);
                }
                var finalPath = TrySetFinalFileName(path, summary.MatchId, summary.MatchDate,
                    summary.HomeName, summary.AwayName, summary.HomeGoals, summary.AwayGoals,
                    summary.CompetitionUid, summary.CompetitionName);
                Database?.Notify(finalPath);
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                ArchiveDiagnostics.Warning($"Unable to recover GAME_MATCH archive {Path.GetFileName(path)}: {ex.Message}");
            }
        }
    }

    private IEnumerable<string> EnumerateArchivePaths() => EnumerateDirectory(_directory);
    internal static IEnumerable<string> EnumerateDirectory(string directory)
    {
        foreach (var path in Directory.EnumerateFiles(directory, "*.fmlens", SearchOption.TopDirectoryOnly)) yield return path;
        foreach (var child in Directory.EnumerateDirectories(directory))
        {
            if (Path.GetFileName(child) == ".pending" || (File.GetAttributes(child) & FileAttributes.ReparsePoint) != 0) continue;
            foreach (var path in EnumerateDirectory(child)) yield return path;
        }
    }

    private MatchArchiveSummary WithLocation(MatchArchiveSummary summary, string path)
    {
        var relative = Path.GetRelativePath(_directory, path).Replace('\\', '/');
        var directory = Path.GetDirectoryName(relative)?.Replace('\\', '/');
        return summary with { RelativePath = relative, CompetitionFolder = string.IsNullOrWhiteSpace(directory) ? null : directory };
    }

    private void CloseIncompleteLocked()
    {
        if (_archiveWriter is null || _currentPath is null) { CloseWriterLocked(); return; }
        var path = _currentPath; var id = _currentMatchId!; var date = _currentMatchDate;
        var home = _currentHomeName; var away = _currentAwayName; var hg = _currentHomeGoals; var ag = _currentAwayGoals;
        var competition = _currentCompetitionUid; var name = _currentCompetitionName;
        var first = _firstTick; var last = _lastTick; var missing = _missingTicks;
        CloseWriterLocked();
        if (!File.Exists(path)) return;
        path = TrySetFinalFileName(path, id, date, home, away, hg, ag, competition, name);
        WriteCaptureStatus(path, false, false, first, last, missing, competition, name);
        Database?.Notify(path);
    }

}
