namespace FMMatchLens.Plugin.Persistence.Migrations;

internal sealed class V001_InitialDatabase : DatabaseMigration
{
    public override int Version => 1;
    public override string Name => "InitialDatabase";
    public override string Sql => @"
                CREATE TABLE competitions (uid INTEGER PRIMARY KEY CHECK(uid>0), name TEXT);
                CREATE TABLE teams (uid INTEGER PRIMARY KEY CHECK(uid>0), name TEXT);
                CREATE TABLE players (uid INTEGER PRIMARY KEY CHECK(uid>0), display_name TEXT);
                CREATE TABLE IF NOT EXISTS archives (
                    archive_id INTEGER PRIMARY KEY AUTOINCREMENT, relative_path TEXT NOT NULL UNIQUE,
                    home_team_uid INTEGER REFERENCES teams(uid), away_team_uid INTEGER REFERENCES teams(uid),
                    home_club_uid INTEGER, away_club_uid INTEGER, file_size INTEGER NOT NULL, modified_ticks INTEGER NOT NULL,
                    indexer_version INTEGER NOT NULL, started_at INTEGER NOT NULL,
                    match_date TEXT, season TEXT NOT NULL, competition_uid INTEGER REFERENCES competitions(uid),
                    total_goals INTEGER NOT NULL, home_goals INTEGER NOT NULL, away_goals INTEGER NOT NULL,
                    ended INTEGER NOT NULL CHECK(ended IN (0,1)), ended_at INTEGER,
                    frame_count INTEGER NOT NULL, first_tick INTEGER NOT NULL, last_tick INTEGER NOT NULL,
                    home_human INTEGER, away_human INTEGER, player_result TEXT,
                    is_mine INTEGER NOT NULL, favorite INTEGER NOT NULL DEFAULT 0 CHECK(favorite IN (0,1)),
                    last_viewed_at INTEGER, search_text TEXT NOT NULL, summary_json TEXT);
                CREATE TABLE archive_players (
                    archive_id INTEGER NOT NULL REFERENCES archives(archive_id) ON DELETE CASCADE,
                    player_uid INTEGER NOT NULL REFERENCES players(uid),
                    isHome INTEGER NOT NULL CHECK(isHome IN (0,1)), shirt_number INTEGER,
                    PRIMARY KEY(archive_id,isHome,player_uid));
                CREATE INDEX ix_archive_player ON archive_players(player_uid,archive_id);
                CREATE INDEX ix_archive_home_team ON archives(home_team_uid,match_date);
                CREATE INDEX ix_archive_away_team ON archives(away_team_uid,match_date);
                CREATE TABLE IF NOT EXISTS index_errors (
                    relative_path TEXT PRIMARY KEY, message TEXT NOT NULL, attempted_at INTEGER NOT NULL);
                CREATE INDEX IF NOT EXISTS ix_archive_date ON archives(match_date DESC, archive_id);
                CREATE INDEX IF NOT EXISTS ix_archive_started ON archives(started_at DESC, archive_id);
                CREATE INDEX IF NOT EXISTS ix_archive_season_date ON archives(season, match_date DESC, archive_id);
                CREATE INDEX IF NOT EXISTS ix_archive_comp_date ON archives(competition_uid, match_date DESC, archive_id);
                CREATE INDEX IF NOT EXISTS ix_archive_mine_date ON archives(is_mine, match_date DESC, archive_id);
                CREATE VIRTUAL TABLE IF NOT EXISTS archive_search USING fts5(
                    search_text, content='archives', content_rowid='archive_id', tokenize='trigram');
                CREATE TRIGGER IF NOT EXISTS archive_search_insert AFTER INSERT ON archives BEGIN
                    INSERT INTO archive_search(rowid,search_text) VALUES(new.archive_id,new.search_text);
                END;
                CREATE TRIGGER IF NOT EXISTS archive_search_delete AFTER DELETE ON archives BEGIN
                    INSERT INTO archive_search(archive_search,rowid,search_text) VALUES('delete',old.archive_id,old.search_text);
                END;
                CREATE TRIGGER IF NOT EXISTS archive_search_update AFTER UPDATE ON archives BEGIN
                    INSERT INTO archive_search(archive_search,rowid,search_text) VALUES('delete',old.archive_id,old.search_text);
                    INSERT INTO archive_search(rowid,search_text) VALUES(new.archive_id,new.search_text);
                END;
                CREATE VIEW IF NOT EXISTS archive_matches AS SELECT a.*,c.name AS competition_name,h.name AS home_name,w.name AS away_name
                    FROM archives a LEFT JOIN competitions c ON c.uid=a.competition_uid
                    LEFT JOIN teams h ON h.uid=a.home_team_uid LEFT JOIN teams w ON w.uid=a.away_team_uid;
";
}
