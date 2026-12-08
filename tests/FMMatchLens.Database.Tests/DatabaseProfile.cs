using System.Text.Json;
using FMMatchLens.Plugin.Persistence;
using FMMatchLens.Plugin.Services;
using static FMMatchLens.Plugin.Persistence.SqliteCommands;

internal static class DatabaseProfile
{
    internal static async Task Run(string source)
    {
        // Profile a disposable copy; never open or alter the running game's database.
        var profileRoot = Directory.CreateTempSubdirectory("fmmatchlens-database-profile-").FullName;
        var root = Path.Combine(profileRoot, "matches");
        Directory.CreateDirectory(root);
        try
        {
            var paths = MatchArchiveStore.EnumerateDirectory(source).ToArray();
            foreach (var path in paths)
            {
                var destination = Path.Combine(root, Path.GetRelativePath(source, path));
                Directory.CreateDirectory(Path.GetDirectoryName(destination)!);
                File.Copy(path, destination);
            }
            object status;
            using (var store = new MatchArchiveStore(root, enableSqliteDatabase: true))
            {
                store.StartDatabase();
                var initializeDeadline = DateTime.UtcNow.AddMinutes(5);
                while (store.Database is null)
                {
                    var pending = JsonSerializer.SerializeToElement(store.DatabaseStatus);
                    if (!pending.GetProperty("enabled").GetBoolean()) throw new Exception("Database failed to initialize.");
                    if (DateTime.UtcNow > initializeDeadline) throw new TimeoutException("Database initialization timed out.");
                    await Task.Delay(25);
                }
                var database = store.Database ?? throw new Exception("Database failed to initialize.");
                var deadline = DateTime.UtcNow.AddMinutes(5);
                while (true)
                {
                    var state = JsonSerializer.SerializeToElement(database.Status, DatabaseJson.Options);
                    if (state.GetProperty("lastError").ValueKind != JsonValueKind.Null)
                        throw new Exception(state.GetProperty("lastError").GetString());
                    if (!state.GetProperty("indexing").GetBoolean()) break;
                    if (DateTime.UtcNow > deadline) throw new TimeoutException("Initial index profile timed out.");
                    await Task.Delay(100);
                }
                status = database.Status;
                var first = database.Query(new()).Items.FirstOrDefault();
                if (first is not null)
                {
                    if (!store.TryReadFrames(first.MatchId, first.LastTick, null, 1, 1, out var slice) ||
                        slice.Archive.ArchiveId != first.ArchiveId || slice.Archive.MatchId != first.MatchId ||
                        slice.Frames.Count != 1)
                        throw new Exception("Database archive reference must resolve replay frames and preserve API summary identity.");
                    if (database.Preview(first.MatchId) is null) throw new Exception("Indexed compact preview must be queryable.");
                }
            }
            using (var db = new SqliteConnectionFactory(new DatabaseOptions(root)).Open())
            {
                Console.WriteLine(JsonSerializer.Serialize(new
                {
                    scope = "Fresh indexing of copied archives outside the game; includes archive parsing/decompression allocations, not file-copy time. Runtime: " + Environment.Version,
                    sourceFiles = paths.Length,
                    databaseBytes = new FileInfo(new DatabaseOptions(root).DatabasePath).Length,
                    previewCount = Scalar(db, "SELECT COUNT(*) FROM archives WHERE summary_json IS NOT NULL"),
                    previewJsonBytes = Scalar(db, "SELECT SUM(length(CAST(summary_json AS BLOB))) FROM archives"),
                    indexErrors = Scalar(db, "SELECT COUNT(*) FROM index_errors"),
                    competitions = Scalar(db, "SELECT COUNT(*) FROM competitions"),
                    teams = Scalar(db, "SELECT COUNT(*) FROM teams"),
                    players = Scalar(db, "SELECT COUNT(*) FROM players"),
                    archivePlayers = Scalar(db, "SELECT COUNT(*) FROM archive_players"),
                    status
                }, DatabaseJson.Options));
            }
            using (var db = new SqliteConnectionFactory(new DatabaseOptions(root)).Open())
                Execute(db, "DELETE FROM momentum_events; DELETE FROM archive_event_indexes");
            using (var upgraded = new ArchiveDatabase(root))
            {
                var deadline = DateTime.UtcNow.AddMinutes(5);
                while (JsonSerializer.SerializeToElement(upgraded.Status, DatabaseJson.Options).GetProperty("indexing").GetBoolean())
                {
                    if (DateTime.UtcNow > deadline) throw new TimeoutException("Event upgrade profile timed out.");
                    await Task.Delay(100);
                }
                Console.WriteLine("Event-only upgrade: " + JsonSerializer.Serialize(upgraded.Status, DatabaseJson.Options));
            }
            using (var warm = new ArchiveDatabase(root))
            {
                var deadline = DateTime.UtcNow.AddMinutes(5);
                while (JsonSerializer.SerializeToElement(warm.Status, DatabaseJson.Options).GetProperty("indexing").GetBoolean())
                {
                    if (DateTime.UtcNow > deadline) throw new TimeoutException("Reopen profile timed out.");
                    await Task.Delay(100);
                }
                Console.WriteLine("Warm reopen: " + JsonSerializer.Serialize(warm.Status, DatabaseJson.Options));
            }
        }
        finally { Directory.Delete(profileRoot, recursive: true); }
    }
}
