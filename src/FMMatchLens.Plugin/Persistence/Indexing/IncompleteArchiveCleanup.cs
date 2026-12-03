using FMMatchLens.Plugin.Diagnostics;
using Microsoft.Data.Sqlite;
using static FMMatchLens.Plugin.Persistence.SqliteCommands;

namespace FMMatchLens.Plugin.Persistence.Indexing;

/// <summary>Removes unfinished archives from earlier runs after the initial index is reconciled.</summary>
internal sealed class IncompleteArchiveCleanup(string root, DateTime startupTimeUtc)
{
    internal void Run(SqliteConnection db, CancellationToken cancellationToken)
    {
        var candidates = new List<(long Id, string RelativePath, long Size, long Modified)>();
        using (var command = Command(db, "SELECT archive_id,relative_path,file_size,modified_ticks FROM archives WHERE ended=0 AND modified_ticks<=$startup",
                   ("$startup", startupTimeUtc.Ticks)))
        using (var reader = command.ExecuteReader())
            while (reader.Read()) candidates.Add((reader.GetInt64(0), reader.GetString(1), reader.GetInt64(2), reader.GetInt64(3)));

        var removed = 0;
        foreach (var candidate in candidates)
        {
            cancellationToken.ThrowIfCancellationRequested();
            try
            {
                var path = ResolvePath(candidate.RelativePath);
                if (path is null) continue;
                // Keep files written or replaced since startup, including captures made before SQLite starts.
                // Deny writers while verifying and deleting; allow deletion of our own open handle on Windows.
                using var archive = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete);
                var info = new FileInfo(path);
                if (info.CreationTimeUtc > startupTimeUtc || info.LastWriteTimeUtc.Ticks != candidate.Modified ||
                    archive.Length != candidate.Size) continue;
                var sidecar = path + ".capture.json";
                if (File.Exists(sidecar) && (File.GetAttributes(sidecar) & FileAttributes.ReparsePoint) != 0) continue;
                File.Delete(sidecar);
                File.Delete(path);
                // Foreign keys and existing triggers maintain participants, duplicate groups and search entries.
                Execute(db, "DELETE FROM archives WHERE archive_id=$id AND ended=0", ("$id", candidate.Id));
                Execute(db, "DELETE FROM index_errors WHERE relative_path=$path", ("$path", candidate.RelativePath));
                removed++;
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                ArchiveDiagnostics.Warning($"Unable to clean unfinished archive {candidate.RelativePath}: {ex.Message}");
            }
        }
        if (removed > 0) ArchiveDiagnostics.Info($"Removed {removed} unfinished match archive(s) from previous runs.");
    }

    private string? ResolvePath(string relativePath)
    {
        if (Path.IsPathRooted(relativePath)) return null;
        var archiveRoot = Path.TrimEndingDirectorySeparator(Path.GetFullPath(root));
        var path = Path.GetFullPath(Path.Combine(archiveRoot, relativePath));
        var comparison = OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal;
        if (!path.StartsWith(archiveRoot + Path.DirectorySeparatorChar, comparison) ||
            !string.Equals(Path.GetExtension(path), ".fmlens", StringComparison.OrdinalIgnoreCase)) return null;
        // Do not follow junctions or symbolic links when deleting files recorded in the database.
        for (var current = path; current is not null; current = Path.GetDirectoryName(current))
        {
            if ((File.GetAttributes(current) & FileAttributes.ReparsePoint) != 0) return null;
            if (string.Equals(current, archiveRoot, comparison)) return path;
        }
        return null;
    }
}
