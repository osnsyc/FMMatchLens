using FMMatchLens.Plugin.Persistence;
using FMMatchLens.Plugin.Persistence.Migrations;
using FMMatchLens.Plugin.Persistence.Queries;
using Microsoft.Data.Sqlite;
using static FMMatchLens.Plugin.Persistence.SqliteCommands;

internal static class DuplicateArchiveChecks
{
    internal static void Run()
    {
        var root = Path.Combine(Path.GetTempPath(), "fmmatchlens-duplicates-" + Guid.NewGuid().ToString("N"));
        var factory = new SqliteConnectionFactory(new DatabaseOptions(Path.Combine(root, "matches")));
        void Check(bool condition, string message) { if (!condition) throw new Exception(message); }
        try
        {
            new DatabaseInitializer(factory, new DatabaseMigrator(new DatabaseMigration[]
                { new V001_InitialDatabase(), new V002_FixtureNames() })).Initialize();
            using (var db = factory.Open())
            {
                Execute(db, "INSERT INTO teams VALUES(1,'Home'),(2,'Away'),(3,'Other home'),(4,'Other away'); INSERT INTO competitions VALUES(1,'League'),(2,'Cup');");
                Insert(db, 1); Insert(db, 2); // Existing V2 duplicates must be backfilled.
            }
            new DatabaseInitializer(factory).Initialize();
            using (var db = factory.Open())
            {
                long Members() => Convert.ToInt64(Scalar(db, "SELECT COUNT(*) FROM archive_duplicates"));
                Check(Members() == 2, "Migration backfills both members");
                Insert(db, 3); Insert(db, 4);
                Check(Members() == 4 && Convert.ToInt32(Scalar(db, "SELECT COUNT(DISTINCT group_id) FROM archive_duplicates")) == 1,
                    "Two, three and four archives use one group, not pairs");
                for (var id = 5; id <= 10; id++) Insert(db, id, variant: id - 5);
                Check(Members() == 4, "Changing any of the six key fields prevents grouping");
                Execute(db, "UPDATE archives SET home_goals=9,total_goals=9,favorite=1 WHERE archive_id=2");
                Check(Members() == 4, "Scores and preferences do not affect fixture identity");
                Execute(db, "UPDATE archives SET match_date='2026-08-30' WHERE archive_id=4");
                Check(Members() == 3, "Reindexing removes membership from old group");
                Execute(db, "UPDATE archives SET match_date='2026-08-29' WHERE archive_id=4");
                Check(Members() == 4, "Reindexing rejoins matching group");
                Execute(db, "DELETE FROM archives WHERE archive_id=1");
                Check(Members() == 3 && Convert.ToInt64(Scalar(db, "SELECT MIN(group_id) FROM archive_duplicates")) == 2,
                    "Deleting first archive reassigns surviving group");
                Execute(db, "DELETE FROM archives WHERE archive_id=3");
                Check(Members() == 2, "Deleting from triple retains pair");
                Execute(db, "DELETE FROM archives WHERE archive_id=4");
                Check(Members() == 0, "Singleton stops being a duplicate");
                Insert(db, 11); Insert(db, 12);
                Execute(db, "UPDATE archives SET home_club_uid=NULL,away_club_uid=NULL,match_date=NULL,competition_uid=NULL WHERE archive_id IN (11,12)");
                Check(Convert.ToInt32(Scalar(db, "SELECT COUNT(*) FROM archive_duplicates WHERE archive_id IN (11,12)")) == 2,
                    "Identical null fields compare equally");
                Execute(db, "UPDATE archives SET home_club_uid=11 WHERE archive_id=12");
                Check(Convert.ToInt32(Scalar(db, "SELECT COUNT(*) FROM archive_duplicates WHERE archive_id IN (11,12)")) == 0,
                    "Null and non-null keys are different");
                using var command = Command(db, "PRAGMA foreign_key_check");
                using var reader = command.ExecuteReader();
                Check(!reader.Read(), "Duplicate membership preserves foreign keys");
                Execute(db, "UPDATE archives SET home_club_uid=11,away_club_uid=22,match_date='2026-08-29',competition_uid=1 WHERE archive_id IN (11,12)");
            }
            var queries = new MatchLibraryQueries(factory);
            var page = queries.Query(new(PageSize: 1, Search: "a2"));
            Check(page.Items.Count == 1 && page.Items[0].DuplicateGroupId.HasValue,
                "Duplicate flag survives filtering to a single archive");
            Check(queries.Get(page.Items[0].MatchId)?.DuplicateGroupId == page.Items[0].DuplicateGroupId,
                "Single archive lookup exposes same group");
            new DatabaseInitializer(factory).Initialize();
            Check(queries.Query(new(Search: "a2")).Items[0].DuplicateGroupId.HasValue, "Group persists across initialization");
            Console.WriteLine("Duplicate archive checks passed.");
        }
        finally { SqliteConnection.ClearAllPools(); if (Directory.Exists(root)) Directory.Delete(root, true); }
    }

    private static void Insert(SqliteConnection db, int id, int variant = -1) => Execute(db, @"
        INSERT INTO archives(archive_id,relative_path,home_team_uid,away_team_uid,home_club_uid,away_club_uid,
            match_date,competition_uid,file_size,modified_ticks,indexer_version,started_at,season,total_goals,
            home_goals,away_goals,ended,frame_count,first_tick,last_tick,is_mine,search_text)
        VALUES($id,$path,$home,$away,$hc,$ac,$date,$comp,0,0,1,$id,'2026/27',0,0,0,1,1,1,1,0,$search)",
        ("$id", id), ("$path", $"a{id}.fmlens"), ("$search", $"a{id}"),
        ("$home", variant == 0 ? 3 : 1), ("$away", variant == 1 ? 4 : 2),
        ("$hc", variant == 2 ? 33 : 11), ("$ac", variant == 3 ? 44 : 22),
        ("$date", variant == 4 ? "2026-08-31" : "2026-08-29"), ("$comp", variant == 5 ? 2 : 1));
}
