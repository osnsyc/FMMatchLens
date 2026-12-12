using System.Text.Json;
using FMMatchLens.Plugin.Domain;
using FMMatchLens.Plugin.Persistence.Indexing;
using static FMMatchLens.Plugin.Persistence.SqliteCommands;

namespace FMMatchLens.Plugin.Persistence.Queries;

internal sealed partial class MatchLibraryQueries
{
    internal List<NativeMomentumEventData>? EventPage(string reference, long size, long modified, int offset, int count)
    {
        if (!ArchiveReference.TryParse(reference, out var id)) return null;
        using var db = Open();
        using var transaction = db.BeginTransaction(deferred: true);
        if (Scalar(db, @"SELECT 1 FROM archive_event_indexes WHERE archive_id=$id AND file_size=$size
            AND modified_ticks=$modified AND indexer_version=$version", ("$id", id), ("$size", size),
            ("$modified", modified), ("$version", ArchiveIndexVersions.MomentumEvents)) is null) return null;
        using var command = Command(db, @"SELECT sequence_index,event_index,tick,lateral,longitudinal,trajectory_json,
            team_side,player_slot,player_uid,receiver_slot,receiver_uid,event_type,flags,completion_tick
            FROM momentum_events WHERE archive_id=$id ORDER BY sequence_index LIMIT $count OFFSET $offset",
            ("$id", id), ("$count", count), ("$offset", offset));
        using var r = command.ExecuteReader();
        var rows = new List<NativeMomentumEventData>();
        while (r.Read())
        {
            // v4 indexes keep only positive UIDs, valid receiver slots and positive completion ticks.
            // A NULL cannot distinguish absent values from local identities or other sentinels.
            if (r.IsDBNull(8) || r.IsDBNull(9) || r.IsDBNull(10) || r.IsDBNull(13)) return null;
            var points = JsonSerializer.Deserialize<float[][]>(r.GetString(5))!;
            rows.Add(new(r.GetInt32(1), r.GetInt32(2), r.GetFloat(3), r.GetFloat(4),
                points.Select(p => new NativeMomentumTrajectoryPoint(p[0], p[1])).ToArray(),
                (TeamSide)r.GetInt32(6), r.GetInt32(7), r.GetInt64(8),
                r.GetInt32(9), r.GetInt64(10),
                r.GetInt32(11), r.GetInt32(12), r.GetInt32(0),
                r.GetInt32(13)));
        }
        return rows;
    }
}
