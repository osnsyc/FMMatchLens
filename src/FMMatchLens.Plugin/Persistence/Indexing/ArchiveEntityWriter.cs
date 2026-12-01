using FMMatchLens.Plugin.Services;
using FMMatchLens.Plugin.Domain;
using Microsoft.Data.Sqlite;
using static FMMatchLens.Plugin.Persistence.SqliteCommands;

namespace FMMatchLens.Plugin.Persistence.Indexing;

/// <summary>Identity references only. Match snapshots do not imply membership or transfer history.</summary>
internal static class ArchiveEntityWriter
{
internal static uint? ValidUid(uint? uid) => uid is > 0 ? uid : null;
    internal static uint? TeamUid(RealtimeTeamMetadata? team) => ValidUid(team?.Uid) ?? ValidUid(team?.ClubUid);

    internal static void UpsertEntities(SqliteConnection db, ArchiveIndexData data)
    {
        if (ValidUid(data.Summary.CompetitionUid) is { } competition)
            Execute(db, @"INSERT INTO competitions(uid,name) VALUES($uid,$name)
                ON CONFLICT(uid) DO UPDATE SET name=COALESCE(competitions.name,excluded.name)",
                ("$uid", competition), ("$name", Name(data.Summary.CompetitionName)));
        foreach (var team in new[] { data.Metadata?.Home, data.Metadata?.Away })
            if (TeamUid(team) is { } uid)
                Execute(db, @"INSERT INTO teams(uid,name) VALUES($uid,$name)
                    ON CONFLICT(uid) DO UPDATE SET name=COALESCE(teams.name,excluded.name)",
                    ("$uid", uid), ("$name", Name(team?.Name)));
        foreach (var player in data.Players)
            Execute(db, @"INSERT INTO players(uid,display_name) VALUES($uid,$name)
                ON CONFLICT(uid) DO UPDATE SET display_name=COALESCE(players.display_name,excluded.display_name)",
                ("$uid", player.Uid), ("$name", Name(player.DisplayName)));
    }

    internal static void ReplaceParticipants(SqliteConnection db, string relativePath, ArchiveIndexData data)
    {
        var archiveId = Convert.ToInt64(Scalar(db, "SELECT archive_id FROM archives WHERE relative_path=$p", ("$p", relativePath)));
        Execute(db, "DELETE FROM archive_players WHERE archive_id=$id", ("$id", archiveId));
        foreach (var player in data.Players)
            Execute(db, @"INSERT INTO archive_players(archive_id,player_uid,isHome,shirt_number)
                VALUES($id,$uid,$home,$number)",
                ("$id", archiveId), ("$uid", player.Uid),
                ("$home", player.Team == TeamSide.Home ? 1 : 0), ("$number", player.ShirtNumber));
    }

    private static string? Name(string? name) => string.IsNullOrWhiteSpace(name) ? null : name.Trim();
}
