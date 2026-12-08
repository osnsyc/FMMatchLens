using FMMatchLens.Plugin.Domain;
using FMMatchLens.Plugin.Persistence;
using FMMatchLens.Plugin.Persistence.Indexing;
using FMMatchLens.Plugin.Services;
using static FMMatchLens.Plugin.Persistence.SqliteCommands;

internal static class MomentumIndexChecks
{
    internal static async Task Run(string root)
    {
        void Check(bool condition, string message) { if (!condition) throw new Exception(message); }
        var matches = Path.Combine(root, "matches");
        Directory.CreateDirectory(matches);
        var connections = new SqliteConnectionFactory(new DatabaseOptions(matches));
        new DatabaseInitializer(connections).Initialize();
        var e = new NativeMomentumEventData(0, 4, 1, 2,
            new[] { new NativeMomentumTrajectoryPoint(1, 2), new NativeMomentumTrajectoryPoint(3, 4) },
            TeamSide.Home, 10, 999, 255, 0, 7, 257, 0, 8);
        RealtimeTickFrame Frame(string id, int tick, params NativeMomentumEventData[] events) =>
            new(tick, id, tick, tick, 1, 0, null, null, 0, 0, 0, 34, 52.5f,
                events, Array.Empty<MomentumTickData>(), Array.Empty<MomentumTickData>(),
                default, default, Array.Empty<PlayerTickData>());
        var path = Path.Combine(matches, "existing.fmlens");
        RealtimeMatchMetadata Metadata(string id) => new(id, 100, 0,
            new RealtimeTeamMetadata(null, null, "Home", null, null, null, null),
            new RealtimeTeamMetadata(null, null, "Away", null, null, null, null),
            Array.Empty<RealtimePlayerMetadata>(), HalfPitchWidth: 34, HalfPitchLength: 55);
        IReadOnlyList<LogicalMomentumEvent>? recordedEvents;
        using (var writer = new ArchiveWriter(path, "existing", 100, ArchiveWriteOptions.Default with { ChunkTicks = 1 }, collectEvents: true))
        {
            writer.WriteMetadata(Metadata("existing"));
            writer.Append(Frame("existing", 4, e));
            writer.Append(Frame("existing", 5, e with { EventIndex = 3, Flags = 259, ReceiverPlayerSlot = 6, ReceiverPlayerId = 888 }));
            writer.Complete(101);
            recordedEvents = writer.CompletedEvents;
            Check(recordedEvents is { Count: 1 } && recordedEvents[0].Event.Flags == 259,
                "Archive worker produces a final event snapshot including late revisions");
        }
        var indexer = new ArchiveIndexWriter(matches);
        using (var db = connections.Open())
        {
            indexer.Index(db, path);
            Check(Convert.ToInt32(Scalar(db, "SELECT COUNT(*) FROM archives WHERE half_pitch_width=34 AND half_pitch_length=55")) == 1,
                "Initial 2.14 indexing reads venue dimensions from metadata, not frame compatibility fields");
            Check(Convert.ToInt32(Scalar(db, "SELECT COUNT(*) FROM momentum_events")) == 1, "Revisions deduplicate by sequence");
            Check(Convert.ToInt32(Scalar(db, "SELECT COUNT(*) FROM momentum_events WHERE flags=259 AND event_index=3 AND player_uid=999 AND receiver_uid=888 AND json_array_length(trajectory_json)=2")) == 1,
                "Latest revision and full trajectory indexed without player metadata");
            Execute(db, "DELETE FROM momentum_events; DELETE FROM archive_event_indexes;");
            var info = new FileInfo(path);
            var snapshot = new ArchiveEventSnapshot(info.Length, info.LastWriteTimeUtc.Ticks, recordedEvents!);
            using (var locked = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.None))
                indexer.Index(db, path, snapshot);
            Check(Convert.ToInt32(Scalar(db, "SELECT COUNT(*) FROM momentum_events WHERE flags=259")) == 1
                && Convert.ToInt32(Scalar(db, "SELECT COUNT(*) FROM index_errors")) == 0,
                "Matching snapshot writes without reopening archive for event extraction");
            Execute(db, "DELETE FROM momentum_events; DELETE FROM archive_event_indexes;");
            var wrongEvents = new[] { recordedEvents![0] with { Event = e with { Flags = 999 } } };
            indexer.Index(db, path, new ArchiveEventSnapshot(info.Length + 1, info.LastWriteTimeUtc.Ticks, wrongEvents));
            Check(Convert.ToInt32(Scalar(db, "SELECT COUNT(*) FROM momentum_events WHERE flags=259")) == 1,
                "Mismatched snapshot fingerprint falls back to archive extraction");
            // Simulate an upgraded database whose summary was already indexed before events existed.
            Execute(db, "UPDATE archives SET favorite=1,half_pitch_width=NULL,half_pitch_length=NULL; DELETE FROM momentum_events; DELETE FROM archive_event_indexes;");
        }
        using (var database = new ArchiveDatabase(matches))
        {
            await Until(() => Count("SELECT COUNT(*) FROM archive_event_indexes") == 1);
            Check(Count("SELECT COUNT(*) FROM momentum_events") == 1, "Startup backfills previously indexed archives");
            Check(Count("SELECT COUNT(*) FROM archives WHERE favorite=1") == 1, "Backfill preserves preferences");
            Check(Count("SELECT COUNT(*) FROM archives WHERE half_pitch_width=34 AND half_pitch_length=55") == 1,
                "Upgrade reads 2.14 pitch metadata during event extraction");
        }
        using (var db = connections.Open())
        {
            Execute(db, "UPDATE archive_event_indexes SET indexer_version=0; DELETE FROM momentum_events;");
            indexer.Index(db, path);
            Check(Convert.ToInt32(Scalar(db, "SELECT event_count FROM archive_event_indexes")) == 1, "Event extraction version forces backfill");
            // An invalid replacement must leave the last successful event snapshot intact.
            File.WriteAllText(path, "broken");
            indexer.Index(db, path);
            Check(Convert.ToInt32(Scalar(db, "SELECT COUNT(*) FROM momentum_events")) == 1, "Failed extraction preserves previous events");
            Check(Convert.ToInt32(Scalar(db, "SELECT COUNT(*) FROM index_errors")) == 1, "Failed extraction records an error");
        }
        // Exercise the actual store -> archive chunk -> background SQLite notification path.
        var liveRoot = Path.Combine(root, "live", "matches");
        var liveConnections = new SqliteConnectionFactory(new DatabaseOptions(liveRoot));
        using (var store = new MatchArchiveStore(liveRoot,
                   ArchiveWriteOptions.Default with { ChunkTicks = 1, MaxChunkLatencyMilliseconds = 100 }, true))
        {
            store.StartDatabase();
            await Until(() => store.Database is not null);
            store.Begin("live", DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
            store.WriteMetadata(Metadata("live"));
            store.Append(Frame("live", 4, e));
            store.Append(Frame("live", 5));
            // An explicit notification and a complete scan must both ignore the open capture.
            var pendingPath = Directory.GetFiles(Path.Combine(liveRoot, ".pending"), "*.fmlens").Single();
            store.Database!.Notify(pendingPath);
            var pendingScan = store.Database.RequestScan();
            await Until(() => System.Text.Json.JsonSerializer.SerializeToElement(store.Database.Status)
                .GetProperty("completedScanId").GetInt64() >= pendingScan);
            Check(LiveCount("SELECT COUNT(*) FROM momentum_events") == 0, "No event writes during recording");
            Check(LiveCount("SELECT COUNT(*) FROM archives") == 0, "No archive indexing during recording");
            store.Append(Frame("live", 6, e with { Flags = 259 }));
            store.Complete("live");
            await Until(() => LiveCount("SELECT COUNT(*) FROM momentum_events e JOIN archives a USING(archive_id) WHERE a.ended=1 AND e.flags=259") == 1);
            Check(LiveCount("SELECT COUNT(*) FROM archives WHERE half_pitch_width=34 AND half_pitch_length=55") == 1,
                "Completion snapshot indexing retains 2.14 pitch metadata");
            using (var db = liveConnections.Open())
                Execute(db, "CREATE TABLE event_writes(value INTEGER); CREATE TRIGGER count_event_insert AFTER INSERT ON momentum_events BEGIN INSERT INTO event_writes VALUES(1); END;");
            var scan = store.Database.RequestScan();
            await Until(() => System.Text.Json.JsonSerializer.SerializeToElement(store.Database.Status)
                .GetProperty("completedScanId").GetInt64() >= scan);
            Check(LiveCount("SELECT COUNT(*) FROM momentum_events") == 1, "Completion writes one final event snapshot");
            Check(LiveCount("SELECT event_count FROM archive_event_indexes") == 1, "Final event index state matches data");
            Check(LiveCount("SELECT COUNT(*) FROM event_writes") == 0, "Unchanged completed archives are not rewritten");
            store.Begin("interrupted", DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
            store.Append(Frame("interrupted", 4, e));
            store.CloseIncomplete("interrupted");
            var interruptedScan = store.Database.RequestScan();
            await Until(() => System.Text.Json.JsonSerializer.SerializeToElement(store.Database.Status)
                .GetProperty("completedScanId").GetInt64() >= interruptedScan);
            Check(LiveCount("SELECT COUNT(*) FROM momentum_events") == 1, "Interrupted captures do not write events");
        }
        var logRoot = Path.Combine(root, "progress", "matches");
        Directory.CreateDirectory(logRoot);
        var logConnections = new SqliteConnectionFactory(new DatabaseOptions(logRoot));
        new DatabaseInitializer(logConnections).Initialize();
        for (var i = 0; i < 21; i++)
            using (var writer = new ArchiveWriter(Path.Combine(logRoot, $"{i}.fmlens"), $"log-{i}", 100, ArchiveWriteOptions.Default))
                writer.Complete(101);
        var messages = new List<string>();
        FMMatchLens.Plugin.Diagnostics.ArchiveDiagnostics.Configure(_ => { }, messages.Add, messages.Add);
        try
        {
            using var db = logConnections.Open();
            var reconciler = new ArchiveReconciler(logRoot, new ArchiveIndexWriter(logRoot));
            reconciler.Reconcile(db, CancellationToken.None);
            Check(messages.Count == 4 && messages[1].Contains("10/21") && messages[2].Contains("20/21")
                && messages[3].Contains("完成所有存档解析"), "Backfill progress logs are batched every ten archives");
            messages.Clear();
            reconciler.Reconcile(db, CancellationToken.None);
            Check(messages.Count == 0, "Unchanged scans do not repeat progress logs");
        }
        finally { FMMatchLens.Plugin.Diagnostics.ArchiveDiagnostics.Configure(_ => { }, Console.WriteLine, _ => { }); }
        Console.WriteLine("Momentum event indexing checks passed.");

        int Count(string sql) { using var db = connections.Open(); return Convert.ToInt32(Scalar(db, sql)); }
        int LiveCount(string sql) { using var db = liveConnections.Open(); return Convert.ToInt32(Scalar(db, sql)); }
        static async Task Until(Func<bool> predicate)
        {
            var deadline = DateTime.UtcNow.AddSeconds(20);
            while (!predicate())
            {
                if (DateTime.UtcNow >= deadline) throw new TimeoutException("Momentum indexing timed out.");
                await Task.Delay(25);
            }
        }
    }
}
