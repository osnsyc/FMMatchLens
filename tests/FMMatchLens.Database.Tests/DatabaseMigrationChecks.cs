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
            Check(Convert.ToInt32(Scalar(db, "PRAGMA user_version")) == 4, "Fresh database schema version");
            Check(Convert.ToInt32(Scalar(db, "PRAGMA application_id")) == DatabaseMigrator.ApplicationId, "Database identity");
            Check(Convert.ToInt32(Scalar(db, "SELECT COUNT(*) FROM database_migrations")) == 4, "Migrations recorded");
            Check(Convert.ToInt32(Scalar(db, "SELECT [notnull] FROM pragma_table_info('archives') WHERE name='modified_ticks'")) == 1,
                "Initial schema includes required archive fingerprints");
        }
        new DatabaseInitializer(fresh).Initialize();
        Check(Directory.GetFiles(fresh.Options.DataRoot, "*.bak").Length == 0, "Fresh/current databases need no backup");

        foreach (var oldVersion in new[] { 1, 2, 3 })
        {
            var existing = Connections($"momentum-upgrade-v{oldVersion}");
            var history = new DatabaseMigration[]
                { new V001_InitialDatabase(), new V002_FixtureNames(), new V003_ArchiveDuplicates() };
            new DatabaseInitializer(existing, new DatabaseMigrator(history.Take(oldVersion).ToArray())).Initialize();
            using (var db = existing.Open())
            {
                Execute(db, "INSERT INTO archives(relative_path,file_size,modified_ticks,indexer_version,started_at,season,total_goals,home_goals,away_goals,ended,frame_count,first_tick,last_tick,is_mine,search_text,favorite,last_viewed_at) VALUES('kept.fmlens',0,0,1,0,'unknown',0,0,0,0,0,-1,-1,0,'kept fixture',1,123)");
                Execute(db, "INSERT INTO players VALUES(42,'Kept player'); INSERT INTO archive_players VALUES(1,42,1,9);");
            }
            // Use the same default initializer invoked when opening an existing archive directory.
            new DatabaseInitializer(existing).Initialize();
            using (var db = existing.Open())
            {
                Check(Convert.ToInt32(Scalar(db, "PRAGMA user_version")) == 4, $"V{oldVersion} upgrades to momentum schema");
                Check(Convert.ToInt32(Scalar(db, "SELECT COUNT(*) FROM database_migrations")) == 4, "Complete migration history");
                Check(Convert.ToInt32(Scalar(db, "SELECT COUNT(*) FROM archives WHERE archive_id=1 AND favorite=1 AND last_viewed_at=123")) == 1, "Momentum upgrade preserves archives and preferences");
                Check(Convert.ToInt32(Scalar(db, "SELECT COUNT(*) FROM archive_players WHERE archive_id=1 AND player_uid=42")) == 1, "Momentum upgrade preserves participants");
                Check(Convert.ToInt32(Scalar(db, "SELECT COUNT(*) FROM archive_search WHERE archive_search MATCH 'fixture'")) == 1, "Momentum upgrade preserves search");
                Check(Convert.ToInt32(Scalar(db, "SELECT COUNT(*) FROM archive_event_indexes")) == 0, "Existing archives remain unindexed until event extraction");
                Check(Convert.ToInt32(Scalar(db, "SELECT COUNT(*) FROM sqlite_master WHERE type='index' AND tbl_name='momentum_events' AND name LIKE 'ix_momentum_%'")) == 4, "Event search indexes created");
                const string insertEvent = "INSERT INTO momentum_events(archive_id,sequence_index,event_index,event_type,flags,team_side,player_slot,player_uid,tick,lateral,longitudinal) VALUES($archive,$seq,0,7,257,$team,10,$uid,4,0.5,0)";
                Execute(db, insertEvent, ("$archive", 1), ("$seq", 0), ("$team", 0), ("$uid", 999));
                Check(Convert.ToInt32(Scalar(db, "SELECT COUNT(*) FROM momentum_events WHERE player_uid=999 AND trajectory_json='[]' AND receiver_uid IS NULL AND completion_tick IS NULL")) == 1, "Events accept UIDs missing from player metadata and optional fields");
                Fails(() => Execute(db, insertEvent, ("$archive", 1), ("$seq", 0), ("$team", 0), ("$uid", 999)), "Duplicate event identity rejected");
                Fails(() => Execute(db, insertEvent, ("$archive", 1), ("$seq", -1), ("$team", 0), ("$uid", 999)), "Negative sequence rejected");
                Fails(() => Execute(db, insertEvent, ("$archive", 1), ("$seq", 1), ("$team", 2), ("$uid", 999)), "Invalid team rejected");
                Fails(() => Execute(db, insertEvent, ("$archive", 1), ("$seq", 1), ("$team", 0), ("$uid", 0)), "Invalid UID rejected");
                Fails(() => Execute(db, insertEvent, ("$archive", 999), ("$seq", 1), ("$team", 0), ("$uid", 999)), "Missing archive rejected");
                Execute(db, "INSERT INTO archive_event_indexes VALUES(1,1,0,0,1,123)");
            }
            new DatabaseInitializer(existing).Initialize();
            Check(Directory.GetFiles(existing.Options.DataRoot, "*.bak").Length == 1, "Momentum upgrade backs up once and repeated startup is idempotent");
            using (var db = existing.Open())
            {
                Check(Convert.ToInt32(Scalar(db, "SELECT COUNT(*) FROM momentum_events")) == 1, "Repeated startup retains events");
                Check(Convert.ToInt32(Scalar(db, "SELECT COUNT(*) FROM archive_event_indexes")) == 1, "Repeated startup retains index state");
                Execute(db, "DELETE FROM archives WHERE archive_id=1");
                Check(Convert.ToInt32(Scalar(db, "SELECT COUNT(*) FROM momentum_events")) == 0, "Archive deletion cascades events");
                Check(Convert.ToInt32(Scalar(db, "SELECT COUNT(*) FROM archive_event_indexes")) == 0, "Archive deletion cascades event index state");
            }
        }

        var upgrade = Connections("upgrade");
        new DatabaseInitializer(upgrade, new DatabaseMigrator(new DatabaseMigration[] { new V001_InitialDatabase() })).Initialize();
        using (var db = upgrade.Open())
        {
            Execute(db, "PRAGMA journal_mode=WAL");
            Execute(db, "INSERT INTO archives(relative_path,file_size,modified_ticks,indexer_version,started_at,season,total_goals,home_goals,away_goals,ended,frame_count,first_tick,last_tick,is_mine,search_text,favorite,last_viewed_at) VALUES('kept.fmlens',0,0,1,0,'unknown',0,0,0,0,0,-1,-1,0,'',1,123)");
            Execute(db, "INSERT INTO players VALUES(42,'Kept player'); INSERT INTO archive_players VALUES(1,42,1,9);");
            Execute(db, "UPDATE archives SET search_text='kept fixture',summary_json='{\"h\":null,\"a\":null,\"p\":null}'; UPDATE sqlite_sequence SET seq=100 WHERE name='archives';");
        }
        var second = new V002_FixtureNames();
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
            Check(Convert.ToInt32(Scalar(db, "SELECT COUNT(*) FROM archive_players WHERE archive_id=1 AND player_uid=42")) == 1,
                "Rebuilding archives retains child references");
            Check(Convert.ToInt32(Scalar(db, "SELECT COUNT(*) FROM archive_search WHERE archive_search MATCH 'fixture'")) == 1,
                "Rebuilt full-text search retains archive rows");
            Check(Convert.ToInt64(Scalar(db, "SELECT seq FROM sqlite_sequence WHERE name='archives'")) == 100,
                "Migration preserves deleted archive ID high-water mark");
            Check(Convert.ToInt32(Scalar(db, "SELECT COUNT(*) FROM pragma_table_info('archives') WHERE name IN ('stage_name','round_name','leg_name') AND type='TEXT' AND [notnull]=0")) == 3,
                "Fixture columns are nullable TEXT");
            Check(Convert.ToInt32(Scalar(db, "SELECT cid FROM pragma_table_info('archives') WHERE name='stage_name'")) ==
                Convert.ToInt32(Scalar(db, "SELECT cid FROM pragma_table_info('archives') WHERE name='match_date'")) + 1,
                "Fixture columns follow match_date");
            Check(Convert.ToInt32(Scalar(db, "SELECT COUNT(*) FROM archives WHERE stage_name IS NULL AND round_name IS NULL AND leg_name IS NULL AND json_type(summary_json,'$.s[0]')='null' AND json_array_length(summary_json,'$.s')=3 AND json_type(summary_json,'$.stageName') IS NULL")) == 1,
                "V001 rows acquire nullable fixture names in columns and JSON");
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
        Fails(() => new DatabaseInitializer(upgrade, new DatabaseMigrator(new DatabaseMigration[] { new V001_InitialDatabase() })).Initialize(), "Older plugin must reject newer schema");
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
            Check(Convert.ToInt32(Scalar(db, "SELECT COUNT(*) FROM database_migrations")) == 4, "Concurrent initialization applies migrations once");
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
