using System.Diagnostics;
using System.Text.Json;
using FMMatchLens.Plugin.Persistence;
using FMMatchLens.Plugin.Persistence.Indexing;
using static FMMatchLens.Plugin.Persistence.SqliteCommands;

internal static class EventWriteProfile
{
    internal static void Run(string source)
    {
        var decode = Stopwatch.StartNew();
        var events = ArchiveMomentumEventWriter.Extract(source);
        var extractionMs = decode.Elapsed.TotalMilliseconds;
        var directory = Directory.CreateTempSubdirectory("fmmatchlens-event-profile-").FullName;
        try
        {
            var connections = new SqliteConnectionFactory(new DatabaseOptions(Path.Combine(directory, "matches")));
            new DatabaseInitializer(connections).Initialize();
            using var db = connections.Open();
            Execute(db, @"INSERT INTO archives(relative_path,file_size,modified_ticks,indexer_version,started_at,
                season,total_goals,home_goals,away_goals,ended,frame_count,first_tick,last_tick,is_mine,search_text)
                VALUES('profile.fmlens',0,0,3,0,'unknown',0,0,0,1,0,0,0,0,'')");
            var baselineBytes = Directory.GetFiles(directory).Sum(path => new FileInfo(path).Length);
            var allocated = GC.GetTotalAllocatedBytes(precise: true);
            var started = Stopwatch.StartNew();
            using (var transaction = db.BeginTransaction())
            {
                ArchiveMomentumEventWriter.Replace(db, 1, new FileInfo(source).Length, 0, events);
                transaction.Commit();
            }
            var writeMs = started.Elapsed.TotalMilliseconds;
            var allocatedBytes = GC.GetTotalAllocatedBytes(precise: true) - allocated;
            var stored = Convert.ToInt64(Scalar(db, "SELECT COUNT(*) FROM momentum_events"));
            if (stored != events.Count) throw new Exception("Event profile row count mismatch.");
            Console.WriteLine(JsonSerializer.Serialize(new
            {
                scope = "First event-only write into a fresh migrated database, including transaction commit and four event indexes; excludes extraction, database initialization, summary/player indexing and game capture. Allocations are cumulative, not retained memory.",
                events = events.Count, extractionMs, writeMs, allocatedBytes,
                fileGrowthBytes = Directory.GetFiles(directory).Sum(path => new FileInfo(path).Length) - baselineBytes
            }));
        }
        finally { Directory.Delete(directory, recursive: true); }
    }
}
