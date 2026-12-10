using System.Text.Json;
using FMMatchLens.Plugin.Persistence;
using FMMatchLens.Plugin.Services;
using static FMMatchLens.Plugin.Persistence.SqliteCommands;

internal static class IncrementalIndexChecks
{
    internal static async Task Run(string root)
    {
        void Check(bool value, string message) { if (!value) throw new Exception(message); }
        async Task Scanned(ArchiveDatabase database)
        {
            var deadline = DateTime.UtcNow.AddSeconds(15);
            while (true)
            {
                var state = JsonSerializer.SerializeToElement(database.Status);
                if (state.GetProperty("lastError").ValueKind != JsonValueKind.Null)
                    throw new Exception(state.GetProperty("lastError").GetString());
                if (state.GetProperty("completedScanId").GetInt64() >= 1) return;
                if (DateTime.UtcNow >= deadline) throw new TimeoutException("Incremental scan timed out.");
                await Task.Delay(20);
            }
        }
        var matches = Path.Combine(root, "matches");
        Directory.CreateDirectory(matches);
        var path = Path.Combine(matches, "kept.fmlens");
        void Write(long start)
        {
            using var writer = new ArchiveWriter(path, "kept", start, ArchiveWriteOptions.Default);
            writer.Complete(start + 1);
        }
        Write(100);
        var connections = new SqliteConnectionFactory(new DatabaseOptions(matches));
        using (var database = new ArchiveDatabase(matches))
        {
            await Scanned(database);
            var id = database.Query(new()).Items.Single().MatchId;
            database.SavePreferences(new(new() { [id] = true }, new()));
        }
        Check(Directory.GetFiles(root, "*.bak").Length == 0, "Initial schema needs no fingerprint upgrade backup");
        using (var db = connections.Open())
            Execute(db, "CREATE TABLE index_writes(value INTEGER); CREATE TRIGGER count_index_updates AFTER UPDATE ON archives BEGIN INSERT INTO index_writes VALUES(1); END;");
        var size = new FileInfo(path).Length;
        var timestamp = File.GetLastWriteTimeUtc(path);
        // An unchanged archive must not be opened or rewritten, even after process state is lost.
        using (var exclusive = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.None))
        using (var reopened = new ArchiveDatabase(matches))
        {
            await Scanned(reopened);
            Check(reopened.Query(new(Scope: "favorites")).TotalCount == 1, "Warm scan preserves favorites");
            using var db = connections.Open();
            Check(Convert.ToInt64(Scalar(db, "SELECT COUNT(*) FROM index_writes")) == 0, "Warm scan skips unchanged index writes");
            Check(Convert.ToInt64(Scalar(db, "SELECT COUNT(*) FROM index_errors")) == 0, "Warm scan does not open unchanged archives");
        }
        Write(200);
        Check(new FileInfo(path).Length == size, "Replacement fixture has the same size");
        File.SetLastWriteTimeUtc(path, timestamp.AddSeconds(2));
        using (var reopened = new ArchiveDatabase(matches))
        {
            await Scanned(reopened);
            Check(reopened.Query(new()).Items.Single().StartedUnixMilliseconds == 200, "Same-size replacement is reindexed on restart");
        }
        using (var db = connections.Open())
            Execute(db, "UPDATE archives SET indexer_version=0; DELETE FROM index_writes;");
        using (var reopened = new ArchiveDatabase(matches))
        {
            await Scanned(reopened);
            using var db = connections.Open();
            Check(Convert.ToInt64(Scalar(db, "SELECT COUNT(*) FROM index_writes")) == 1, "Extraction version forces reindex");
        }
        var deferred = Path.Combine(root, "deferred", "matches");
        using (var store = new MatchArchiveStore(deferred, enableSqliteDatabase: true))
        {
            Check(!File.Exists(new DatabaseOptions(deferred).DatabasePath), "Pending hook does not initialize SQLite");
            using (var writer = new ArchiveWriter(Path.Combine(deferred, "early.fmlens"), "early-capture", 100, ArchiveWriteOptions.Default))
                writer.Complete(101);
            var legacyId = store.List(0, 5).Items.Single().MatchId;
            store.StartDatabase();
            var deadline = DateTime.UtcNow.AddSeconds(15);
            while (store.Database is null)
            {
                if (DateTime.UtcNow >= deadline) throw new TimeoutException("Deferred database not published.");
                await Task.Delay(20);
            }
            await Scanned(store.Database);
            Check(store.Database.Query(new()).TotalCount == 1, "Capture completed before publication is discovered");
            Check(store.TryReadPreview(legacyId, out _), "Preview survives transition from file IDs to database IDs");
            foreach (var reference in new[] { legacyId, store.Database.Query(new()).Items.Single().MatchId })
            {
                using var raw = store.OpenArchiveFile(reference);
                Check(raw is not null, "Raw download supports capture IDs and database references after publication");
                using var output = new MemoryStream();
                raw!.CopyTo(output);
                Check(output.ToArray().SequenceEqual(File.ReadAllBytes(Path.Combine(deferred, "early.fmlens"))),
                    "Database reference downloads the original archive bytes");
            }
        }
        var stopped = new MatchArchiveStore(Path.Combine(root, "stopped", "matches"), enableSqliteDatabase: true);
        stopped.StartDatabase();
        stopped.Dispose();
        stopped.StartDatabase();
        Check(stopped.Database is null, "Unload during initialization does not publish or restart database");
        var failedRoot = Path.Combine(root, "failed", "matches");
        using (var failed = new MatchArchiveStore(failedRoot, enableSqliteDatabase: true))
        {
            File.WriteAllText(new DatabaseOptions(failedRoot).DatabasePath, "not a database");
            failed.StartDatabase();
            var deadline = DateTime.UtcNow.AddSeconds(15);
            while (JsonSerializer.SerializeToElement(failed.DatabaseStatus).GetProperty("initializing").GetBoolean())
            {
                if (DateTime.UtcNow >= deadline) throw new TimeoutException("Initialization failure not reported.");
                await Task.Delay(20);
            }
            Check(!JsonSerializer.SerializeToElement(failed.DatabaseStatus).GetProperty("enabled").GetBoolean(), "Initialization failure enables legacy fallback");
        }
        Console.WriteLine("Incremental indexing and deferred database lifecycle checks passed.");
    }
}
