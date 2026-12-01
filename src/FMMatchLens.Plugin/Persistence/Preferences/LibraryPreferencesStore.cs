using FMMatchLens.Plugin.Persistence.Queries;
using Microsoft.Data.Sqlite;
using static FMMatchLens.Plugin.Persistence.SqliteCommands;

namespace FMMatchLens.Plugin.Persistence.Preferences;

internal sealed class LibraryPreferencesStore
{
    private readonly SqliteConnectionFactory _connections;
    private SqliteConnection Open() => _connections.Open();
    internal LibraryPreferencesStore(SqliteConnectionFactory connections) => _connections = connections;
    // Preferences belong to the archive row and are deleted with that archive.
    public void SavePreferences(LibraryPreferences prefs)
    {
        using var db = Open();
        using var transaction = db.BeginTransaction();
        foreach (var (id, favorite) in prefs.Favorites)
            if (ArchiveReference.TryParse(id, out var archiveId))
                Execute(db, "UPDATE archives SET favorite=$value WHERE archive_id=$id", ("$id", archiveId), ("$value", favorite ? 1 : 0));
        foreach (var (id, viewed) in prefs.Viewed)
            if (ArchiveReference.TryParse(id, out var archiveId))
                Execute(db, "UPDATE archives SET last_viewed_at=MAX(COALESCE(last_viewed_at,0),$value) WHERE archive_id=$id",
                    ("$id", archiveId), ("$value", viewed));
        transaction.Commit();
    }
}
