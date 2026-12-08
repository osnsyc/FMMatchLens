using System.Text.Json;
using Microsoft.Data.Sqlite;
using static FMMatchLens.Plugin.Persistence.SqliteCommands;
namespace FMMatchLens.Plugin.Persistence.Indexing;
internal sealed class ArchiveIndexWriter
{
    private readonly string _root;
    private readonly ArchiveIndexExtractor _extractor = new();
    internal ArchiveIndexWriter(string root) => _root = root;

    internal bool NeedsEvents(SqliteConnection db, string path)
    {
        var info = new FileInfo(path);
        var relative = Path.GetRelativePath(_root, path).Replace(Path.DirectorySeparatorChar, '/');
        return Convert.ToInt32(Scalar(db, @"SELECT COUNT(*) FROM archives a
            LEFT JOIN archive_event_indexes e ON a.archive_id=e.archive_id WHERE a.relative_path=$p
            AND ((a.ended=0 AND a.file_size=$s AND a.modified_ticks=$m)
                OR (e.file_size=$s AND e.modified_ticks=$m AND e.indexer_version=$v))",
            ("$p", relative), ("$s", info.Length), ("$m", info.LastWriteTimeUtc.Ticks),
            ("$v", ArchiveIndexVersions.MomentumEvents))) == 0;
    }
    internal void Index(SqliteConnection db, string path, ArchiveEventSnapshot? snapshot = null)
    {
        var relative = Path.GetRelativePath(_root, path).Replace(Path.DirectorySeparatorChar, '/');
        // Active captures are never read or indexed, even after an explicit notification.
        if (relative.StartsWith(".pending/", StringComparison.Ordinal)) return;
        try
        {
            var info = new FileInfo(path);
            var fingerprint = (info.Length, info.LastWriteTimeUtc.Ticks);
            var summaryCurrent = Convert.ToInt32(Scalar(db, "SELECT COUNT(*) FROM archives WHERE relative_path=$p AND file_size=$s AND modified_ticks=$m AND indexer_version=$v",
                    ("$p", relative), ("$s", info.Length), ("$m", fingerprint.Ticks), ("$v", ArchiveIndexVersions.Summary))) != 0;
            var eventsCurrent = Convert.ToInt32(Scalar(db, @"SELECT COUNT(*) FROM archive_event_indexes e
                JOIN archives a ON a.archive_id=e.archive_id WHERE a.relative_path=$p
                AND e.file_size=$s AND e.modified_ticks=$m AND e.indexer_version=$v",
                ("$p", relative), ("$s", info.Length), ("$m", fingerprint.Ticks), ("$v", ArchiveIndexVersions.MomentumEvents))) != 0;
            if (summaryCurrent && eventsCurrent) return;
            if (summaryCurrent && Convert.ToInt32(Scalar(db,
                    "SELECT ended FROM archives WHERE relative_path=$p", ("$p", relative))) == 0) return;
            IReadOnlyList<FMMatchLens.Plugin.Domain.LogicalMomentumEvent>? events =
                snapshot is not null && snapshot.FileSize == fingerprint.Length && snapshot.ModifiedTicks == fingerprint.Ticks
                    ? snapshot.Events : null;
            InvalidDataException? eventError = null;
            if (summaryCurrent)
            {
                // Upgrade: reuse pitch fields decoded with events; no summary/preview extraction.
                float? halfWidth = null, halfLength = null;
                events ??= ArchiveMomentumEventWriter.Extract(path, out halfWidth, out halfLength);
                info.Refresh();
                if ((info.Length, info.LastWriteTimeUtc.Ticks) != fingerprint) return;
                using var eventTransaction = db.BeginTransaction();
                var id = Convert.ToInt64(Scalar(db, "SELECT archive_id FROM archives WHERE relative_path=$p", ("$p", relative)));
                Execute(db, @"UPDATE archives SET half_pitch_width=COALESCE($w,half_pitch_width),
                    half_pitch_length=COALESCE($l,half_pitch_length) WHERE archive_id=$id",
                    ("$w", ArchiveIndexExtractor.ValidPitch(halfWidth)),
                    ("$l", ArchiveIndexExtractor.ValidPitch(halfLength)), ("$id", id));
                ArchiveMomentumEventWriter.Replace(db, id, fingerprint.Length, fingerprint.Ticks, events);
                Execute(db, "DELETE FROM index_errors WHERE relative_path=$p", ("$p", relative));
                eventTransaction.Commit();
                return;
            }
            ArchiveIndexData data;
            try
            {
                data = _extractor.Extract(path, relative, !eventsCurrent && events is null, out var extracted);
                events ??= extracted;
            }
            catch (InvalidDataException ex)
            {
                // Keep legacy/incomplete summary support if event decoding is unavailable.
                eventError = ex;
                data = _extractor.Extract(path, relative);
            }
            var s = data.Summary;
            if (!s.Ended) events = null;
            info.Refresh();
            if ((info.Length, info.LastWriteTimeUtc.Ticks) != fingerprint) return;
            using var transaction = db.BeginTransaction();
            ArchiveEntityWriter.UpsertEntities(db, data);
            Execute(db, @"INSERT INTO archives(relative_path,home_club_uid,away_club_uid,file_size,modified_ticks,indexer_version,started_at,match_date,stage_name,round_name,leg_name,season,
                competition_uid,home_team_uid,away_team_uid,total_goals,home_goals,away_goals,ended,ended_at,
                frame_count,first_tick,last_tick,home_human,away_human,player_result,is_mine,search_text,summary_json,half_pitch_width,half_pitch_length)
                VALUES($p,$hc,$ac,$size,$modified,$v,$start,$date,$stage,$round,$leg,$season,$comp,$home,$away,$goals,$hg,$ag,$ended,$end,
                $frames,$first,$last,$hh,$ah,$result,$mine,$search,$json,$pw,$pl)
                ON CONFLICT(relative_path) DO UPDATE SET home_club_uid=excluded.home_club_uid,away_club_uid=excluded.away_club_uid,file_size=excluded.file_size,modified_ticks=excluded.modified_ticks,indexer_version=excluded.indexer_version,
                started_at=excluded.started_at,match_date=excluded.match_date,stage_name=excluded.stage_name,round_name=excluded.round_name,leg_name=excluded.leg_name,season=excluded.season,
                competition_uid=excluded.competition_uid,home_team_uid=excluded.home_team_uid,away_team_uid=excluded.away_team_uid,
                total_goals=excluded.total_goals,home_goals=excluded.home_goals,away_goals=excluded.away_goals,
                ended=excluded.ended,ended_at=excluded.ended_at,frame_count=excluded.frame_count,
                first_tick=excluded.first_tick,last_tick=excluded.last_tick,home_human=excluded.home_human,
                away_human=excluded.away_human,player_result=excluded.player_result,is_mine=excluded.is_mine,
                search_text=excluded.search_text,summary_json=excluded.summary_json,
                half_pitch_width=excluded.half_pitch_width,half_pitch_length=excluded.half_pitch_length",
                ("$p", relative), ("$hc", data.Metadata?.Home.ClubUid), ("$ac", data.Metadata?.Away.ClubUid), ("$size", info.Length), ("$modified", fingerprint.Ticks), ("$v", ArchiveIndexVersions.Summary),
                ("$start", s.StartedUnixMilliseconds), ("$date", data.Date), ("$stage", data.Metadata?.StageName), ("$round", data.Metadata?.RoundName), ("$leg", data.Metadata?.LegName), ("$season", data.Season),
                ("$comp", ArchiveEntityWriter.ValidUid(s.CompetitionUid)),
                ("$home", ArchiveEntityWriter.TeamUid(data.Metadata?.Home)), ("$away", ArchiveEntityWriter.TeamUid(data.Metadata?.Away)),
                ("$goals", s.HomeGoals + s.AwayGoals), ("$hg", s.HomeGoals), ("$ag", s.AwayGoals),
                ("$ended", s.Ended), ("$end", s.EndedUnixMilliseconds), ("$frames", s.FrameCount),
                ("$first", s.FirstTick), ("$last", s.LastTick), ("$hh", s.HomeManagerIsHumanControlled),
                ("$ah", s.AwayManagerIsHumanControlled), ("$result", s.PlayerResult?.ToString().ToLowerInvariant()),
                ("$mine", s.HomeManagerIsHumanControlled == true || s.AwayManagerIsHumanControlled == true || s.PlayerResult.HasValue),
                ("$search", DatabaseSearchText.Normalize($"{s.HomeName} {s.AwayName} {s.CompetitionName} {data.Date} {s.HomeGoals}-{s.AwayGoals}")),
                ("$json", data.Preview), ("$pw", data.HalfPitchWidth), ("$pl", data.HalfPitchLength));
            ArchiveEntityWriter.ReplaceParticipants(db, relative, data);
            if (events is not null)
            {
                var id = Convert.ToInt64(Scalar(db, "SELECT archive_id FROM archives WHERE relative_path=$p", ("$p", relative)));
                ArchiveMomentumEventWriter.Replace(db, id, fingerprint.Length, fingerprint.Ticks, events);
            }
            Execute(db, "DELETE FROM index_errors WHERE relative_path=$p", ("$p", relative));
            transaction.Commit();
            // An unsupported/corrupt event stream must not hide an otherwise readable match summary.
            if (eventError is not null) throw eventError;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or InvalidDataException)
        {
            Execute(db, @"INSERT INTO index_errors VALUES($p,$error,$at) ON CONFLICT(relative_path)
                DO UPDATE SET message=excluded.message,attempted_at=excluded.attempted_at",
                ("$p", relative), ("$error", ex.Message), ("$at", DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()));
        }
    }
}
