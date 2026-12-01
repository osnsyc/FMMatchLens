using FMMatchLens.Plugin.Services;
using Microsoft.Data.Sqlite;
using static FMMatchLens.Plugin.Persistence.SqliteCommands;

namespace FMMatchLens.Plugin.Persistence.Indexing;

internal sealed class ArchiveReconciler
{
    private readonly string _root;
    private readonly ArchiveIndexWriter _writer;
    internal ArchiveReconciler(string root, ArchiveIndexWriter writer) { _root = root; _writer = writer; }
    internal void Reconcile(SqliteConnection db, CancellationToken cancellationToken)
    {
        var seen = new HashSet<string>(OperatingSystem.IsWindows() ? StringComparer.OrdinalIgnoreCase : StringComparer.Ordinal);
        // Deletions run only after a successful complete walk, never after inaccessible directories.
        foreach (var path in MatchArchiveStore.EnumerateDirectory(_root))
        {
            cancellationToken.ThrowIfCancellationRequested();
            seen.Add(Path.GetRelativePath(_root, path).Replace('\\', '/'));
            _writer.Index(db, path);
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
