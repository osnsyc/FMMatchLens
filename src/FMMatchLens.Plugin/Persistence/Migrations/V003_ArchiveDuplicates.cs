namespace FMMatchLens.Plugin.Persistence.Migrations;

internal sealed class V003_ArchiveDuplicates : DatabaseMigration
{
    public override int Version => 3;
    public override string Name => "ArchiveDuplicates";
    private static readonly string[] Keys =
        { "home_team_uid", "away_team_uid", "home_club_uid", "away_club_uid", "match_date", "competition_uid" };
    private static string Equal(string left, string right) =>
        string.Join(" AND ", Keys.Select(key => $"{left}.{key} IS {right}.{key}"));

    // One member per archive, not pairwise edges: N identical fixtures share the
    // smallest current archive ID as their group ID. IS compares nulls equally.
    private static string Refresh(string row) => $@"
        DELETE FROM archive_duplicates WHERE archive_id IN
            (SELECT a.archive_id FROM archives a WHERE {Equal("a", row)});
        INSERT INTO archive_duplicates(archive_id,group_id)
            SELECT a.archive_id,(SELECT MIN(b.archive_id) FROM archives b WHERE {Equal("a", "b")})
            FROM archives a WHERE {Equal("a", row)}
            AND (SELECT COUNT(*) FROM archives b WHERE {Equal("a", "b")}) > 1;
        ";

    public override string Sql => $@"
        CREATE INDEX ix_archive_duplicate_key ON archives({string.Join(",", Keys)});
        CREATE TABLE archive_duplicates (
            archive_id INTEGER PRIMARY KEY REFERENCES archives(archive_id) ON DELETE CASCADE,
            group_id INTEGER NOT NULL);
        CREATE INDEX ix_archive_duplicate_group ON archive_duplicates(group_id,archive_id);
        INSERT INTO archive_duplicates(archive_id,group_id)
            SELECT archive_id,group_id FROM (
                SELECT archive_id,MIN(archive_id) OVER (PARTITION BY {string.Join(",", Keys)}) AS group_id,
                    COUNT(*) OVER (PARTITION BY {string.Join(",", Keys)}) AS members FROM archives)
            WHERE members > 1;
        CREATE TRIGGER archive_duplicates_insert AFTER INSERT ON archives BEGIN
            {Refresh("NEW")}
        END;
        CREATE TRIGGER archive_duplicates_update AFTER UPDATE OF {string.Join(",", Keys)} ON archives
            WHEN NOT ({Equal("OLD", "NEW")}) BEGIN
            DELETE FROM archive_duplicates WHERE archive_id=OLD.archive_id;
            {Refresh("OLD")}
            {Refresh("NEW")}
        END;
        CREATE TRIGGER archive_duplicates_delete AFTER DELETE ON archives BEGIN
            DELETE FROM archive_duplicates WHERE archive_id=OLD.archive_id;
            {Refresh("OLD")}
        END;
        DROP VIEW archive_matches;
        CREATE VIEW archive_matches AS SELECT a.*,c.name AS competition_name,h.name AS home_name,w.name AS away_name,
            d.group_id AS duplicate_group_id
            FROM archives a LEFT JOIN competitions c ON c.uid=a.competition_uid
            LEFT JOIN teams h ON h.uid=a.home_team_uid LEFT JOIN teams w ON w.uid=a.away_team_uid
            LEFT JOIN archive_duplicates d ON d.archive_id=a.archive_id;
        ";
}
