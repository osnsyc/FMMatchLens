using Microsoft.Data.Sqlite;
using static FMMatchLens.Plugin.Persistence.SqliteCommands;

namespace FMMatchLens.Plugin.Persistence;

internal sealed class DatabaseInitializer
{
    private readonly SqliteConnectionFactory _connections;
    private readonly DatabaseMigrator _migrator;
    public DatabaseInitializer(SqliteConnectionFactory connections, DatabaseMigrator? migrator = null)
    { _connections = connections; _migrator = migrator ?? new DatabaseMigrator(); }

    public void Initialize(DatabaseStartupProgress? progress = null)
    {
        progress?.Begin("open");
        Directory.CreateDirectory(_connections.Options.ArchiveRoot);
        using var db = _connections.Open();
        _migrator.ValidateIdentity(db);
        progress?.Complete("open");
        progress?.Begin("backup");
        if (_migrator.NeedsMigration(db) && Convert.ToInt32(Scalar(db, "PRAGMA user_version")) > 0)
        {
            var backup = _connections.Options.DatabasePath + $".before-migration-{DateTime.UtcNow:yyyyMMddHHmmss}-{Guid.NewGuid():N}.bak";
            using var destination = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = backup, Pooling = false }.ToString());
            destination.Open();
            db.BackupDatabase(destination); // Includes committed WAL data in a consistent snapshot.
            progress?.Complete("backup");
        }
        else progress?.Complete("backup", skipped: true);
        progress?.Begin("migration");
        _migrator.Migrate(db);
        Execute(db, "PRAGMA journal_mode=WAL;");
        progress?.Complete("migration");
    }
}
