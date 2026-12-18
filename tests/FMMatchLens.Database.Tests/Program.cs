using FMMatchLens.Plugin.Persistence;
using FMMatchLens.Plugin.Persistence.Queries;
using System.Text.Json;
using FMMatchLens.Plugin.Services;
using Microsoft.Data.Sqlite;
using FMMatchLens.Plugin.Domain;
using FMMatchLens.Plugin.Diagnostics;
using FMMatchLens.Plugin.Memory;

ArchiveDiagnostics.Configure(_ => { }, Console.WriteLine, _ => { });

if (args.Length == 2 && args[0] == "--verify-event-decoder")
{
    EventDecoderChecks.VerifyArchive(Path.GetFullPath(args[1]));
    return;
}
if (args.Length == 2 && args[0] == "--event-write-profile")
{
    EventWriteProfile.Run(Path.GetFullPath(args[1]));
    return;
}

if (args.Length == 2 && args[0] == "--write-profile")
{
    ArchiveWriteProfile.Run(Path.GetFullPath(args[1]));
    return;
}

if (args.Length == 2 && args[0] == "--distribution")
{
    await DistributionChecks.Run(args[1]);
    return;
}

if (args.Length == 2 && args[0] == "--profile")
{
    await DatabaseProfile.Run(Path.GetFullPath(args[1]));
    return;
}
PreviewProjectionChecks.Run();
EventDecoderChecks.Run();
DuplicateArchiveChecks.Run();
MatchCaptureRuleChecks.Run();

var testRoot = Path.Combine(Path.GetTempPath(), "fmmatchlens-database-" + Guid.NewGuid().ToString("N"));
var root = Path.Combine(testRoot, "matches");
Directory.CreateDirectory(root);
try
{
    await DatabaseStartupChecks.Run(Path.Combine(testRoot, "database-startup-checks"));
    await ArchiveFileChecks.Run(Path.Combine(testRoot, "archive-file-checks"));
    await DatabaseMigrationChecks.Run(Path.Combine(testRoot, "migration-checks"));
    await MomentumIndexChecks.Run(Path.Combine(testRoot, "momentum-checks"));
    await IncrementalIndexChecks.Run(Path.Combine(testRoot, "incremental-checks"));
    await IncompleteArchiveChecks.Run(Path.Combine(testRoot, "incomplete-checks"));
    void Check(bool value, string message) { if (!value) throw new Exception(message); }
    foreach (var mode in new[] { "release", "debug" })
    {
        PluginLogger.Configure(mode);
        var debug = mode == "debug";
        var coverage = new Mode1MatchStageCoverage();
        Check(coverage.WantsFrame(1, false), $"{mode} accepts the first frame");
        coverage.Accepted(1, false);
        Check(!coverage.WantsFrame(1, false) && coverage.WantsFrame(1, true), $"{mode} preserves duplicate and final refresh behavior");
        coverage.Accepted(1, true);
        Check(coverage.LastTick == 1 && coverage.Finished, $"{mode} keeps the capture lifecycle state");
        Check(coverage.Frames == (debug ? 1 : 0) && coverage.FinalRefreshes == (debug ? 1 : 0), $"{mode} gates coverage diagnostics");

        using var archive = new MatchArchiveStore(Path.Combine(testRoot, mode, "matches"));
        archive.Begin("capture-diagnostics", 100);
        archive.Complete("capture-diagnostics");
        var path = archive.LastCompletedPath;
        Check(File.Exists(path), $"{mode} finalizes the archive");
        Check(File.Exists(path + ".capture.json") == debug, $"{mode} gates the diagnostic sidecar");
        Check((archive.LastArchivePerformance is not null) == debug, $"{mode} gates archive writer performance");

        archive.Begin("capture-interrupted", 200);
        archive.CloseIncomplete("capture-interrupted");
        var interrupted = Directory.GetFiles(archive.DirectoryPath, "capture-interrupted.fmlens", SearchOption.AllDirectories).Single();
        Check(File.Exists(interrupted + ".capture.json") == debug, $"{mode} gates the interrupted archive sidecar");
    }
    PluginLogger.Configure("release");
    async Task Until(Func<bool> predicate)
    {
        var deadline = DateTime.UtcNow.AddSeconds(15);
        while (!predicate())
        {
            if (DateTime.UtcNow > deadline) throw new Exception("Database update timed out");
            await Task.Delay(20);
        }
    }
    void Write(string path, string id, long time)
    {
        using var writer = new ArchiveWriter(path, id, time, ArchiveWriteOptions.Default);
        var second = id == "match-b";
        var players = JsonSerializer.Deserialize<RealtimePlayerMetadata[]>("""
            [{"slot":0,"playerId":42,"uid":42,"team":"home","displayName":"Known Player","shirtNumber":9},
             {"slot":20,"playerId":43,"uid":43,"team":"away","displayName":"Substituted Player","shirtNumber":7},
             {"slot":1,"playerId":-2,"uid":null,"team":"home","displayName":"Unknown UID"}]
            """, ArchiveDatabase.Json)!;
        var metadata = new RealtimeMatchMetadata(id, time, -1,
            new RealtimeTeamMetadata(1, 11, second ? "中文队" : "Alpha", null, null, null, null),
            new RealtimeTeamMetadata(2, 22, second ? "Other" : "Beta", null, null, null, null),
            players, second ? "2025-05-01" : "2026-11-30",
            Competition: new RealtimeCompetitionMetadata(99, "Test Cup", null, null, null, null),
            StageName: "League Phase", RoundName: "Round 1", LegName: null);
        writer.WriteMetadata(metadata);
        writer.WriteMetadata(metadata with { CapturedTick = 1, Players = players.Take(1).ToArray() });
        writer.Complete(time + 1);
    }
    var a = Path.Combine(root, "2026-11-30-Alpha-vs-Beta-2-1.fmlens");
    var b = Path.Combine(root, "2025-05-01-中文队-vs-Other-1-0.fmlens");
    Write(a, "match-a", 100);
    Write(b, "match-b", 200);
    Directory.CreateDirectory(Path.Combine(root, ".pending"));
    Write(Path.Combine(root, ".pending", "ignored.fmlens"), "ignored", 300);
    using (var database = new ArchiveDatabase(root))
    {
        await Until(() => database.Query(new()).TotalCount == 2);
        using (var db = new SqliteConnectionFactory(new DatabaseOptions(root)).Open())
        {
            object? Value(string sql) => SqliteCommands.Scalar(db, sql);
            Check(File.Exists(Path.Combine(testRoot, "db.sqlite")) && !File.Exists(Path.Combine(root, "db.sqlite")), "Database is beside matches");
            Check(Convert.ToInt32(Value("SELECT COUNT(*) FROM competitions")) == 1, "Competition identity deduplication");
            Check(Convert.ToInt32(Value("SELECT COUNT(*) FROM archives WHERE stage_name='League Phase' AND round_name='Round 1' AND leg_name IS NULL AND json_extract(summary_json,'$.s[0]')=stage_name AND json_extract(summary_json,'$.s[1]')=round_name AND json_type(summary_json,'$.s[2]')='null' AND json_type(summary_json,'$.stageName') IS NULL")) == 2,
                "Index fixture names in SQLite columns and summary_json");
            Check(Convert.ToInt32(Value("SELECT COUNT(*) FROM teams")) == 2, "Use team UIDs rather than badge club IDs");
            Check(Convert.ToInt32(Value("SELECT COUNT(*) FROM players")) == 2, "Deduplicate positive game UIDs; skip slot fallback IDs");
            Check(Convert.ToInt32(Value("SELECT COUNT(*) FROM archive_players")) == 4, "Keep players from earlier metadata revisions");
            Check(Convert.ToInt32(Value("SELECT COUNT(*) FROM archives WHERE competition_uid=99 AND home_team_uid=1 AND away_team_uid=2")) == 2, "Archive entity foreign keys");
            using var fk = SqliteCommands.Command(db, "PRAGMA foreign_key_check");
            using var reader = fk.ExecuteReader();
            Check(!reader.Read(), "Entity foreign keys are valid");
        }
        var page = database.Query(new(PageSize: 1));
        Check(page.Items[0].StageName == "League Phase" && page.Items[0].RoundName == "Round 1" && page.Items[0].LegName is null,
            "Library API returns nullable fixture names");
        Check(page.Items[0].HomeTeamUid == 1 && page.Items[0].HomeClubUid == 11 &&
            page.Items[0].AwayTeamUid == 2 && page.Items[0].AwayClubUid == 22, "Preserve independent team and club UIDs in API summaries");
        var refreshId = database.RequestScan();
        await Until(() => JsonSerializer.SerializeToElement(database.Status).GetProperty("completedScanId").GetInt64() >= refreshId);
        Check(page.Items[0].RelativePath == Path.GetFileName(a) && page.PageCount == 2, "Date sorting and pagination");
        Check(database.Query(new(Search: "中文")).TotalCount == 1, "Two-character Chinese substring");
        Check(database.Query(new(Search: "Alpha Beta")).TotalCount == 1, "AND search terms");
        Check(database.Query(new(Search: "%_' OR 1=1 --")).TotalCount == 0, "Search is literal and parameterized");
        Check(database.Query(new(Season: "2025/26")).TotalCount == 0, "Season boundary");
        Check(database.Query(new(From: "2026-01-01")).TotalCount == 1, "Date filtering");
        var empty = database.Query(new(Search: "missing", Page: 99));
        Check(empty.Page == 0 && empty.PageCount == 1, "Empty page clamping");
        var rows = database.Query(new()).Items;
        var aRef = rows.Single(x => x.RelativePath == Path.GetFileName(a)).MatchId;
        var bRef = rows.Single(x => x.RelativePath == Path.GetFileName(b)).MatchId;
        database.SavePreferences(new(new() { [aRef] = true }, new() { [bRef] = 123 }));
        Check(database.Query(new(Scope: "favorites")).Items.Single().MatchId == aRef, "Favorite join");
        Check(database.Query(new(Scope: "recent")).Items.Single().LastViewedAt == 123, "Recent join");
        Check(database.FindPath(aRef) == a, "Indexed path lookup");
        var moved = Path.Combine(root, "moved.fmlens");
        File.Move(a, moved);
        File.Delete(b);
        File.WriteAllText(Path.Combine(root, "broken.fmlens"), "broken");
        database.RequestScan();
        await Until(() => database.Query(new()).TotalCount == 1 && database.Query(new()).Items.Single().RelativePath == "moved.fmlens");
        using (var db = new SqliteConnectionFactory(new DatabaseOptions(root)).Open())
        {
            Check(Convert.ToInt32(SqliteCommands.Scalar(db, "SELECT COUNT(*) FROM archive_players")) == 2, "Deleting archives cascades participants");
            Check(Convert.ToInt32(SqliteCommands.Scalar(db, "SELECT COUNT(*) FROM players")) == 2, "Archive cleanup retains base identities");
        }
        Check(database.Query(new(Scope: "favorites")).TotalCount == 0, "Preferences are removed with archive rows");
        Check(database.FindPath(aRef) is null, "Deleted archive references cannot select a different file");
        var movedRef = database.Query(new()).Items.Single().MatchId;
        database.SavePreferences(new(new() { [movedRef] = true }, new()));
        File.Copy(moved, Path.Combine(root, "duplicate.fmlens"));
        database.RequestScan();
        await Until(() => database.Query(new()).TotalCount == 2);
        Check(database.Query(new()).Items.Select(x => x.ArchiveId).Distinct().Count() == 2, "Copied capture IDs have independent archive IDs");
        Check(database.Query(new(Scope: "favorites")).TotalCount == 1, "Copies do not share preferences");
        using var storeRead = new MatchArchiveStore(root);
        // Inspect the persisted schema as well as behavior.
        using var schemaDb = new SqliteConnectionFactory(new DatabaseOptions(root)).Open();
        Check(Convert.ToInt32(SqliteCommands.Scalar(schemaDb, "SELECT COUNT(*) FROM pragma_table_info('archives') WHERE name IN ('match_id','source_scope','competition_name','home_name','away_name')")) == 0, "Removed archive columns");
        Check(Convert.ToInt32(SqliteCommands.Scalar(schemaDb, "SELECT COUNT(*) FROM sqlite_master WHERE name IN ('archive_previews','archive_preferences')")) == 0, "Removed tables");
        Check(Convert.ToInt32(SqliteCommands.Scalar(schemaDb, "SELECT COUNT(*) FROM pragma_table_info('archive_players') WHERE name IN ('source_scope','display_name','position','side')")) == 0, "Slim participant columns");

    }
    using (var reopened = new ArchiveDatabase(root))
    {
        Check(reopened.Query(new()).TotalCount == 2, "Persistent database works before rescan");
        Check(reopened.Query(new(Scope: "favorites")).TotalCount == 1, "Persistent preferences");
    }
    using (var store = new MatchArchiveStore(root, enableSqliteDatabase: true))
    using (var mode0 = store.CreateBackgroundMatchStore())
    using (var mode1 = store.CreateMode1MatchStore())
    {
        Check(store.Database is null, "Database initialization is deferred until hook installation");
        Check(JsonSerializer.SerializeToElement(store.DatabaseStatus).GetProperty("initializing").GetBoolean(), "Pending database reports initializing rather than disabled");
        store.StartDatabase();
        store.StartDatabase();
        await Until(() => store.Database is not null);
        Check(ReferenceEquals(store.Database, mode0.Database) && ReferenceEquals(store.Database, mode1.Database), "All capture stores share database");
        mode0.Dispose();
        Check(store.Database!.Query(new()).TotalCount == 2, "Child disposal does not dispose shared database");
        mode1.Begin("event-notified", 400);
        mode1.Complete("event-notified");
        await Until(() => store.Database.Query(new()).TotalCount == 3);
        Check(store.Database.Query(new()).Items.Any(x => x.FileName == "event-notified.fmlens"), "Finalization notifies shared index queue");
    }
    var disabledRoot = Path.Combine(testRoot, "disabled", "matches");
    using (var disabled = new MatchArchiveStore(disabledRoot))
        Check(disabled.Database is null && !File.Exists(new DatabaseOptions(disabledRoot).DatabasePath), "Default off does not create a database");
    Console.WriteLine("Database integration checks passed.");
}
finally
{
    SqliteConnection.ClearAllPools();
    Directory.Delete(testRoot, recursive: true);
}
