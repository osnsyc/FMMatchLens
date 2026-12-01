using FMMatchLens.Plugin.Persistence;
using FMMatchLens.Plugin.Persistence.Migrations;
using Microsoft.Data.Sqlite;
using static FMMatchLens.Plugin.Persistence.SqliteCommands;

internal static class DatabaseMigrationChecks
{
    internal static async Task Run(string root)
    {
        void Check(bool condition, string message) { if (!condition) throw new Exception(message); }
        void Fails(Action action, string message)
        {
            try { action(); }
            catch (Exception ex) when (ex is InvalidDataException or SqliteException) { return; }
            throw new Exception(message);
        }
        SqliteConnectionFactory Connections(string name)
        {
            var path = Path.Combine(root, name);
            Directory.CreateDirectory(path);
            return new SqliteConnectionFactory(new DatabaseOptions(Path.Combine(path, "matches")));
        }

        var fresh = Connections("fresh");
        new DatabaseInitializer(fresh).Initialize();
        using (var db = fresh.Open())
        {
            Check(Convert.ToInt32(Scalar(db, "PRAGMA user_version")) == 1, "Fresh database schema version");
            Check(Convert.ToInt32(Scalar(db, "PRAGMA application_id")) == DatabaseMigrator.ApplicationId, "Database identity");
            Check(Convert.ToInt32(Scalar(db, "SELECT COUNT(*) FROM database_migrations")) == 1, "Initial migration recorded");
            Check(Convert.ToInt32(Scalar(db, "SELECT [notnull] FROM pragma_table_info('archives') WHERE name='modified_ticks'")) == 1,
                "Initial schema includes required archive fingerprints");
        }
        new DatabaseInitializer(fresh).Initialize();
        Check(Directory.GetFiles(fresh.Options.DataRoot, "*.bak").Length == 0, "Fresh/current databases need no backup");

        var upgrade = Connections("upgrade");
        new DatabaseInitializer(upgrade).Initialize();
        using (var db = upgrade.Open())
        {
            Execute(db, "PRAGMA journal_mode=WAL");
            Execute(db, "INSERT INTO archives(relative_path,file_size,modified_ticks,indexer_version,started_at,season,total_goals,home_goals,away_goals,ended,frame_count,first_tick,last_tick,is_mine,search_text,favorite,last_viewed_at) VALUES('kept.fmlens',0,0,1,0,'unknown',0,0,0,0,0,-1,-1,0,'',1,123)");
        }
        var second = new TestMigration(2, "AddExample", "CREATE TABLE example(value TEXT); INSERT INTO example VALUES('preserved');");
        var upgraded = new DatabaseMigrator(new DatabaseMigration[] { new V001_InitialDatabase(), second });
        new DatabaseInitializer(upgrade, upgraded).Initialize();
        var backups = Directory.GetFiles(upgrade.Options.DataRoot, "*.bak");
        Check(backups.Length == 1, "Upgrade creates one backup");
        using (var backup = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = backups[0], Pooling = false }.ToString()))
        {
            backup.Open();
            Check(Convert.ToInt32(Scalar(backup, "SELECT favorite FROM archives WHERE relative_path='kept.fmlens'")) == 1, "Backup preserves preferences");
        }
        new DatabaseInitializer(upgrade, upgraded).Initialize();
        Check(Directory.GetFiles(upgrade.Options.DataRoot, "*.bak").Length == 1, "Repeated initialization needs no backup");
        using (var db = upgrade.Open())
        {
            Check(Convert.ToInt32(Scalar(db, "PRAGMA user_version")) == 2, "Upgrade advances version");
            Check(Convert.ToInt32(Scalar(db, "SELECT COUNT(*) FROM database_migrations")) == 2, "Upgrade history is unique");
            Check(Convert.ToInt64(Scalar(db, "SELECT last_viewed_at FROM archives WHERE relative_path='kept.fmlens'")) == 123, "Upgrade preserves preferences");
        }
        var broken = new DatabaseMigrator(new DatabaseMigration[] { new V001_InitialDatabase(), second,
            new TestMigration(3, "Fail", "CREATE TABLE partial(value TEXT); INSERT INTO nonexistent VALUES(1);") });
        Fails(() => new DatabaseInitializer(upgrade, broken).Initialize(), "Broken migration must fail");
        using (var db = upgrade.Open())
        {
            Check(Convert.ToInt32(Scalar(db, "PRAGMA user_version")) == 2, "Failure rolls back version");
            Check(Convert.ToInt32(Scalar(db, "SELECT COUNT(*) FROM database_migrations")) == 2, "Failure rolls back history");
            Check(Convert.ToInt32(Scalar(db, "SELECT COUNT(*) FROM sqlite_master WHERE name='partial'")) == 0, "Failure rolls back DDL");
        }
        Fails(() => new DatabaseInitializer(upgrade).Initialize(), "Older plugin must reject newer schema");
        using (var db = fresh.Open()) Execute(db, "UPDATE database_migrations SET checksum='modified'");
        Fails(() => new DatabaseInitializer(fresh).Initialize(), "Migration checksum must be verified");

        var foreign = Connections("foreign");
        using (var db = foreign.Open()) Execute(db, "PRAGMA application_id=123");
        Fails(() => new DatabaseInitializer(foreign).Initialize(), "Foreign application ID must be rejected");
        using (var db = foreign.Open())
            Check(Convert.ToInt32(Scalar(db, "PRAGMA application_id")) == 123, "Foreign database must not be rewritten");

        var concurrent = Connections("concurrent");
        await Task.WhenAll(Task.Run(() => new DatabaseInitializer(concurrent).Initialize()),
            Task.Run(() => new DatabaseInitializer(concurrent).Initialize()));
        using (var db = concurrent.Open())
            Check(Convert.ToInt32(Scalar(db, "SELECT COUNT(*) FROM database_migrations")) == 1, "Concurrent initialization applies migration once");
        Check(new TestMigration(2, "LineEndings", "SELECT 1;\r\n").Checksum ==
            new TestMigration(2, "LineEndings", "SELECT 1;\n").Checksum, "Checksums are platform independent");
        Console.WriteLine("Database migration checks passed.");
    }

    private sealed class TestMigration(int version, string name, string sql) : DatabaseMigration
    {
        public override int Version => version;
        public override string Name => name;
        public override string Sql => sql;
    }
}
