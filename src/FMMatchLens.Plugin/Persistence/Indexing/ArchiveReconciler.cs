using FMMatchLens.Plugin.Services;
using FMMatchLens.Plugin.Diagnostics;
using Microsoft.Data.Sqlite;
using static FMMatchLens.Plugin.Persistence.SqliteCommands;

namespace FMMatchLens.Plugin.Persistence.Indexing;

internal sealed class ArchiveReconciler
{
    private readonly string _root;
    private readonly ArchiveIndexWriter _writer;
    private readonly Dictionary<string, (long Size, long Modified)> _reportedEventWork = new();
    internal ArchiveReconciler(string root, ArchiveIndexWriter writer) { _root = root; _writer = writer; }
    internal void Reconcile(SqliteConnection db, CancellationToken cancellationToken)
    {
        var seen = new HashSet<string>(OperatingSystem.IsWindows() ? StringComparer.OrdinalIgnoreCase : StringComparer.Ordinal);
        // Deletions run only after a successful complete walk, never after inaccessible directories.
        var paths = MatchArchiveStore.EnumerateDirectory(_root).ToArray();
        var pendingEvents = new HashSet<string>(paths.Where(path =>
        {
            if (!_writer.NeedsEvents(db, path)) return false;
            var info = new FileInfo(path);
            return !_reportedEventWork.TryGetValue(path, out var reported)
                || reported != (info.Length, info.LastWriteTimeUtc.Ticks);
        }));
        var parsed = 0;
        var failed = 0;
        if (pendingEvents.Count > 0)
            ArchiveDiagnostics.Info($"Momentum 事件索引：开始解析 {pendingEvents.Count} 个存档。");
        foreach (var path in paths)
        {
            cancellationToken.ThrowIfCancellationRequested();
            seen.Add(Path.GetRelativePath(_root, path).Replace('\\', '/'));
            _writer.Index(db, path);
            if (pendingEvents.Contains(path))
            {
                var info = new FileInfo(path);
                _reportedEventWork[path] = (info.Length, info.LastWriteTimeUtc.Ticks);
                parsed++;
                if (_writer.NeedsEvents(db, path)) failed++;
                // One message per ten archives; warm scans produce no progress logs.
                if (parsed % 10 == 0 && parsed < pendingEvents.Count)
                    ArchiveDiagnostics.Info($"Momentum 事件索引：已解析 {parsed}/{pendingEvents.Count} 个存档。");
            }
        }
        if (parsed > 0)
        {
            if (failed == 0) ArchiveDiagnostics.Info($"Momentum 事件索引：完成所有存档解析（{parsed}/{pendingEvents.Count}）。");
            else ArchiveDiagnostics.Warning($"Momentum 事件索引：已处理 {parsed}/{pendingEvents.Count} 个存档，{failed} 个未完成，将在后续扫描重试。");
        }
        var missing = new List<string>();
        using (var command = Command(db, "SELECT relative_path FROM archives UNION SELECT relative_path FROM index_errors"))
        using (var reader = command.ExecuteReader())
            while (reader.Read()) if (!seen.Contains(reader.GetString(0))) missing.Add(reader.GetString(0));
        using var transaction = db.BeginTransaction();
        foreach (var path in missing)
        {
            Execute(db, "DELETE FROM archives WHERE relative_path=$path", ("$path", path));
            Execute(db, "DELETE FROM index_errors WHERE relative_path=$path", ("$path", path));
        }
        transaction.Commit();
    }
}
