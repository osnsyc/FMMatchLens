using System.Text.Json;
using FMMatchLens.Plugin.Domain;
using FMMatchLens.Plugin.Persistence;
using FMMatchLens.Plugin.Persistence.Indexing;
using FMMatchLens.Plugin.Services;
using static FMMatchLens.Plugin.Persistence.SqliteCommands;

internal static class IncompleteArchiveChecks
{
    internal static async Task Run(string root)
    {
        var matches = Path.Combine(root, "matches");
        Directory.CreateDirectory(matches);
        var connections = new SqliteConnectionFactory(new DatabaseOptions(matches));
        void Check(bool condition, string message) { if (!condition) throw new Exception(message); }
        string Write(string name, bool ended)
        {
            var path = Path.Combine(matches, name + ".fmlens");
            using (var writer = new ArchiveWriter(path, name, 100, ArchiveWriteOptions.Default))
            {
                writer.WriteMetadata(new RealtimeMatchMetadata(name, 100, -1,
                    new RealtimeTeamMetadata(1, 11, "Home", null, null, null, null),
                    new RealtimeTeamMetadata(2, 22, "Away", null, null, null, null),
                    JsonSerializer.Deserialize<RealtimePlayerMetadata[]>(
                        """[{"slot":0,"playerId":42,"uid":42,"team":"home","displayName":"Player"}]""", ArchiveDatabase.Json)!,
                    "2026-08-29"));
                if (ended) writer.Complete(101);
            }
            File.WriteAllText(path + ".capture.json", "{\"complete\":false}");
            return path;
        }
        async Task Scanned(ArchiveDatabase database, long scanId = 1)
        {
            var deadline = DateTime.UtcNow.AddSeconds(15);
            while (true)
            {
                var state = JsonSerializer.SerializeToElement(database.Status);
                if (state.GetProperty("lastError").ValueKind != JsonValueKind.Null)
                    throw new Exception(state.GetProperty("lastError").GetString());
                if (state.GetProperty("completedScanId").GetInt64() >= scanId) return;
                if (DateTime.UtcNow >= deadline) throw new TimeoutException("Startup cleanup timed out.");
                await Task.Delay(20);
            }
        }
        var abandoned = Write("abandoned", false);
        var finished = Write("finished", true);
        var blocked = Write("blocked", false);
        string early;
        string later;
        // The sidecar lock must leave the archive and database row intact for the next launch.
        using (var sidecarLock = new FileStream(blocked + ".capture.json", FileMode.Open, FileAccess.Read, FileShare.None))
        using (var store = new MatchArchiveStore(matches, enableSqliteDatabase: true))
        {
            await Task.Delay(20);
            early = Write("early", false);
            // Even an old last-write timestamp must not make a newly created file eligible.
            File.SetLastWriteTimeUtc(early, DateTime.UtcNow.AddDays(-1));
            store.StartDatabase();
            var deadline = DateTime.UtcNow.AddSeconds(15);
            while (store.Database is null)
            {
                if (DateTime.UtcNow >= deadline) throw new TimeoutException("Database not published.");
                await Task.Delay(20);
            }
            var database = store.Database;
            await Scanned(database);
            Check(!File.Exists(abandoned) && !File.Exists(abandoned + ".capture.json"), "Initial scan cleans old unfinished archive and sidecar from a new database");
            Check(File.Exists(finished) && File.Exists(finished + ".capture.json"), "Ended archive survives even with capture complete=false");
            Check(File.Exists(early) && File.Exists(blocked), "Early capture and locked archive survive startup cleanup");
            Check(database.Query(new()).TotalCount == 3, "Only the deleted archive loses its database row");

            later = Write("later", false);
            database.Notify(later);
            await Scanned(database, database.RequestScan());
            Check(File.Exists(later) && database.Query(new()).TotalCount == 4, "Subsequent scans preserve current-session incomplete captures");
        }
        using (var database = new ArchiveDatabase(matches))
        {
            await Scanned(database);
            Check(database.Query(new()).TotalCount == 1 && File.Exists(finished), "Next launch removes remaining unfinished captures");
            foreach (var path in new[] { early, later, blocked })
                Check(!File.Exists(path) && !File.Exists(path + ".capture.json"), "Restart removes both files");
            using var db = connections.Open();
            Check(Convert.ToInt64(Scalar(db, "SELECT COUNT(*) FROM archive_duplicates")) == 0, "Cleanup removes duplicate memberships and clears the remaining singleton");
            Check(Convert.ToInt64(Scalar(db, "SELECT COUNT(*) FROM archive_players")) == 1, "Cleanup cascades participant rows");
            Execute(db, "INSERT INTO archive_search(archive_search,rank) VALUES('integrity-check',1)");
            using var command = Command(db, "PRAGMA foreign_key_check");
            using var reader = command.ExecuteReader();
            Check(!reader.Read(), "Cleanup preserves foreign keys");
        }

        // A stale database flag is refreshed from the archive before cleanup.
        using (var db = connections.Open()) Execute(db, "UPDATE archives SET ended=0,indexer_version=0");
        using (var database = new ArchiveDatabase(matches))
        {
            await Scanned(database);
            Check(File.Exists(finished) && database.Query(new()).Items.Single().Ended, "Initial reconciliation repairs stale ended flags before deletion");
        }

        // Direct safety checks bypass reconciliation to exercise untrusted/stale database paths.
        var outside = Path.Combine(root, "outside.fmlens");
        File.WriteAllText(outside, "keep");
        using (var db = connections.Open())
        {
            var path = Write("changed", false);
            var writer = new ArchiveIndexWriter(matches);
            writer.Index(db, path);
            File.SetLastWriteTimeUtc(path, DateTime.UtcNow.AddDays(-1));
            var cleanup = new IncompleteArchiveCleanup(matches, DateTime.UtcNow.AddMinutes(1));
            cleanup.Run(db, CancellationToken.None);
            Check(File.Exists(path), "Changed fingerprint is not deleted from a stale index");
            Execute(db, "UPDATE archives SET relative_path='../outside.fmlens' WHERE relative_path='changed.fmlens'");
            cleanup.Run(db, CancellationToken.None);
            Check(File.ReadAllText(outside) == "keep", "Cleanup never follows a database path outside the archive root");
        }
        Console.WriteLine("Incomplete archive startup cleanup checks passed.");
    }
}
