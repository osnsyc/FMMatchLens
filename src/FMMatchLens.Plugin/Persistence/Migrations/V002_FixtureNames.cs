namespace FMMatchLens.Plugin.Persistence.Migrations;

internal sealed class V002_FixtureNames : DatabaseMigration
{
    public override int Version => 2;
    public override string Name => "FixtureNames";
    public override string Sql
    {
        get
        {
            // V001 is immutable (its checksum is recorded). Reuse its schema to
            // rebuild archives with the new columns immediately after match_date.
            var initial = new V001_InitialDatabase().Sql;
            var start = initial.IndexOf("CREATE TABLE IF NOT EXISTS archives", StringComparison.Ordinal);
            var children = initial.IndexOf("CREATE TABLE archive_players", StringComparison.Ordinal);
            var schema = initial.Substring(start, children - start)
                .Replace("archives (", "archives_v2 (")
                .Replace("match_date TEXT,", "match_date TEXT, stage_name TEXT, round_name TEXT, leg_name TEXT,");
            return @"
                CREATE TEMP TABLE saved_archive_sequence AS SELECT seq FROM sqlite_sequence WHERE name='archives';
                CREATE TEMP TABLE saved_archive_players AS SELECT * FROM archive_players;
                DROP TABLE archive_players;
                DROP VIEW archive_matches;
                " + schema + @"
                INSERT INTO archives_v2 SELECT archive_id,relative_path,home_team_uid,away_team_uid,
                    home_club_uid,away_club_uid,file_size,modified_ticks,indexer_version,started_at,
                    match_date,NULL,NULL,NULL,season,competition_uid,total_goals,home_goals,away_goals,
                    ended,ended_at,frame_count,first_tick,last_tick,home_human,away_human,player_result,
                    is_mine,favorite,last_viewed_at,search_text,summary_json FROM archives;
                DROP TABLE archives;
                ALTER TABLE archives_v2 RENAME TO archives;
                INSERT INTO sqlite_sequence(name,seq) SELECT 'archives',0
                    WHERE NOT EXISTS(SELECT 1 FROM sqlite_sequence WHERE name='archives');
                UPDATE sqlite_sequence SET seq=MAX(seq,COALESCE((SELECT MAX(seq) FROM saved_archive_sequence),0)) WHERE name='archives';
                DROP TABLE saved_archive_sequence;
                " + initial.Substring(children) + @"
                INSERT INTO archive_players SELECT * FROM saved_archive_players;
                DROP TABLE saved_archive_players;
                INSERT INTO archive_search(archive_search) VALUES('rebuild');
                UPDATE archives SET summary_json=json_set(summary_json,
                    '$.s',json_array(NULL,NULL,NULL)) WHERE summary_json IS NOT NULL;
                ";
        }
    }
}
