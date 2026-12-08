using FMMatchLens.Plugin.Persistence.Migrations;
using Microsoft.Data.Sqlite;
using static FMMatchLens.Plugin.Persistence.SqliteCommands;

namespace FMMatchLens.Plugin.Persistence;

internal sealed class DatabaseMigrator
{
    // ASCII FMLD. Independent of plugin, archive-format and extraction versions.
    internal const int ApplicationId = 0x464D4C44;
    private readonly IReadOnlyList<DatabaseMigration> _migrations;
    public int CurrentVersion => _migrations.Count;

    public DatabaseMigrator() : this(new DatabaseMigration[] { new V001_InitialDatabase(), new V002_FixtureNames(), new V003_ArchiveDuplicates(), new V004_MomentumEvents() }) { }

    internal DatabaseMigrator(IReadOnlyList<DatabaseMigration> migrations)
    {
        _migrations = migrations;
        for (var i = 0; i < migrations.Count; i++)
            if (migrations[i].Version != i + 1)
                throw new ArgumentException("Database migrations must be contiguous and ordered from version 1.");
    }

    internal void ValidateIdentity(SqliteConnection db)
    {
        var application = Convert.ToInt32(Scalar(db, "PRAGMA application_id"));
        var version = Convert.ToInt32(Scalar(db, "PRAGMA user_version"));
        if (application != 0 && application != ApplicationId)
            throw new InvalidDataException("Database belongs to a different application.");
        if (version > CurrentVersion)
            throw new InvalidDataException("Archive database schema is newer than this plugin.");
        // Only an empty, unversioned database may acquire this application's identity.
        if (application == 0 && (version != 0 || Convert.ToInt64(Scalar(db,
            "SELECT COUNT(*) FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'")) != 0))
            throw new InvalidDataException("Unrecognized database; recreate the development database.");
    }

    internal bool NeedsMigration(SqliteConnection db) =>
        Convert.ToInt32(Scalar(db, "PRAGMA user_version")) < CurrentVersion ||
        Convert.ToInt64(Scalar(db, "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='database_migrations'")) == 0;

    public void Migrate(SqliteConnection db)
    {
        // One transaction covers the complete upgrade. Re-read after acquiring SQLite's
        // write lock so competing plugin processes cannot apply the same migration twice.
        using var transaction = db.BeginTransaction(deferred: false);
        ValidateIdentity(db);
        var version = Convert.ToInt32(Scalar(db, "PRAGMA user_version"));
        var hasHistory = Convert.ToInt64(Scalar(db,
            "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='database_migrations'")) != 0;
        if (!hasHistory && version > 0)
            throw new InvalidDataException("Database migration history is missing.");
        Execute(db, @"CREATE TABLE IF NOT EXISTS database_migrations (
            version INTEGER PRIMARY KEY, name TEXT NOT NULL, checksum TEXT NOT NULL,
            applied_at INTEGER NOT NULL, plugin_version TEXT NOT NULL);");

        var history = new List<(int Version, string Name, string Checksum)>();
        using (var command = Command(db, "SELECT version,name,checksum FROM database_migrations ORDER BY version"))
        using (var reader = command.ExecuteReader())
            while (reader.Read()) history.Add((reader.GetInt32(0), reader.GetString(1), reader.GetString(2)));
        if (history.Count != version) throw new InvalidDataException("Database version and migration history disagree.");
        for (var i = 0; i < history.Count; i++)
        {
            var migration = _migrations[i];
            if (history[i] != (migration.Version, migration.Name, migration.Checksum))
                throw new InvalidDataException($"Database migration {migration.Version} checksum or history mismatch.");
        }
        for (var i = version; i < _migrations.Count; i++)
        {
            var migration = _migrations[i];
            Execute(db, migration.Sql);
            Record(db, migration);
            Execute(db, $"PRAGMA user_version={migration.Version}");
        }
        Execute(db, $"PRAGMA application_id={ApplicationId}");
        using (var command = Command(db, "PRAGMA foreign_key_check"))
        using (var reader = command.ExecuteReader())
            if (reader.Read()) throw new InvalidDataException("Database migration left foreign key violations.");
        transaction.Commit();
    }

    private static void Record(SqliteConnection db, DatabaseMigration migration) => Execute(db,
        "INSERT INTO database_migrations VALUES($version,$name,$checksum,$at,$plugin)",
        ("$version", migration.Version), ("$name", migration.Name), ("$checksum", migration.Checksum),
        ("$at", DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()), ("$plugin", ProjectMetadata.Version));

}
