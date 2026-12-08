using System.Text.Json;
using FMMatchLens.Plugin.Domain;
using FMMatchLens.Plugin.Services;
using Microsoft.Data.Sqlite;
using static FMMatchLens.Plugin.Persistence.SqliteCommands;

namespace FMMatchLens.Plugin.Persistence.Indexing;

internal static class ArchiveMomentumEventWriter
{
    internal static IReadOnlyList<LogicalMomentumEvent> Extract(string path)
    {
        return ArchiveReader.ReadEvents(path);
    }

    internal static IReadOnlyList<LogicalMomentumEvent> Extract(string path, out float? halfWidth, out float? halfLength)
        => ArchiveReader.ReadEvents(path, out halfWidth, out halfLength);

    internal static void Replace(SqliteConnection db, long archiveId, long size, long modified,
        IReadOnlyList<LogicalMomentumEvent> events)
    {
        Execute(db, "DELETE FROM momentum_events WHERE archive_id=$id", ("$id", archiveId));
        using var command = Command(db, @"INSERT INTO momentum_events
            (archive_id,sequence_index,event_index,event_type,flags,team_side,player_slot,player_uid,
             receiver_slot,receiver_uid,tick,completion_tick,lateral,longitudinal,trajectory_json)
            VALUES($archive,$sequence,$index,$type,$flags,$team,$slot,$player,$receiverSlot,$receiver,
                $tick,$completion,$lateral,$longitudinal,$trajectory)");
        foreach (var name in new[] { "$archive", "$sequence", "$index", "$type", "$flags", "$team", "$slot",
                     "$player", "$receiverSlot", "$receiver", "$tick", "$completion", "$lateral", "$longitudinal", "$trajectory" })
            command.Parameters.Add(new SqliteParameter(name, DBNull.Value));
        command.Prepare();
        void Set(string name, object? value) => command.Parameters[name].Value = value ?? DBNull.Value;
        foreach (var logical in events)
        {
            var e = logical.Event;
            Set("$archive", archiveId); Set("$sequence", e.SequenceIndex); Set("$index", e.EventIndex);
            Set("$type", e.EventType); Set("$flags", e.Flags); Set("$team", (int)e.Team);
            Set("$slot", e.PlayerSlot); Set("$player", e.PlayerId > 0 ? e.PlayerId : null);
            Set("$receiverSlot", e.ReceiverPlayerSlot is >= 0 and < 255 ? e.ReceiverPlayerSlot : null);
            Set("$receiver", e.ReceiverPlayerId > 0 ? e.ReceiverPlayerId : null);
            Set("$tick", e.Tick); Set("$completion", e.CompletionTick > 0 ? e.CompletionTick : null);
            Set("$lateral", e.LateralPosition); Set("$longitudinal", e.LongitudinalPosition);
            Set("$trajectory", JsonSerializer.Serialize(e.TrajectoryPoints.Select(p =>
                new[] { p.LateralPosition, p.LongitudinalPosition })));
            command.ExecuteNonQuery();
        }
        Execute(db, @"INSERT INTO archive_event_indexes
            (archive_id,indexer_version,file_size,modified_ticks,event_count,indexed_at)
            VALUES($id,$version,$size,$modified,$count,$at)
            ON CONFLICT(archive_id) DO UPDATE SET indexer_version=excluded.indexer_version,
                file_size=excluded.file_size,modified_ticks=excluded.modified_ticks,
                event_count=excluded.event_count,indexed_at=excluded.indexed_at",
            ("$id", archiveId), ("$version", ArchiveIndexVersions.MomentumEvents), ("$size", size),
            ("$modified", modified), ("$count", Convert.ToInt64(Scalar(db,
                "SELECT COUNT(*) FROM momentum_events WHERE archive_id=$id", ("$id", archiveId)))),
            ("$at", DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()));
    }
}
