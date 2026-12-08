namespace FMMatchLens.Plugin.Persistence.Migrations;

internal sealed class V004_MomentumEvents : DatabaseMigration
{
    public override int Version => 4;
    public override string Name => "MomentumEvents";
    public override string Sql => @"
        -- Half dimensions in metres, matching lateral/longitudinal archive coordinates.
        -- NULL means the archive has no valid dimension; do not assume a standard pitch.
        ALTER TABLE archives ADD COLUMN half_pitch_width REAL CHECK(half_pitch_width > 0 AND half_pitch_width <= 1000);
        ALTER TABLE archives ADD COLUMN half_pitch_length REAL CHECK(half_pitch_length > 0 AND half_pitch_length <= 1000);
        CREATE TABLE momentum_events (
            archive_id INTEGER NOT NULL REFERENCES archives(archive_id) ON DELETE CASCADE,
            sequence_index INTEGER NOT NULL CHECK(sequence_index >= 0),
            event_index INTEGER NOT NULL,
            event_type INTEGER NOT NULL,
            flags INTEGER NOT NULL,
            team_side INTEGER NOT NULL CHECK(team_side IN (0,1)),
            player_slot INTEGER NOT NULL,
            player_uid INTEGER CHECK(player_uid > 0),
            receiver_slot INTEGER,
            receiver_uid INTEGER CHECK(receiver_uid > 0),
            tick INTEGER NOT NULL,
            completion_tick INTEGER,
            lateral REAL NOT NULL,
            longitudinal REAL NOT NULL,
            trajectory_json TEXT NOT NULL DEFAULT '[]',
            PRIMARY KEY(archive_id,sequence_index)
        ) WITHOUT ROWID;
        CREATE INDEX ix_momentum_type ON momentum_events(event_type,archive_id,tick,sequence_index);
        CREATE INDEX ix_momentum_player ON momentum_events(player_uid,event_type,archive_id,tick)
            WHERE player_uid IS NOT NULL;
        CREATE INDEX ix_momentum_receiver ON momentum_events(receiver_uid,event_type,archive_id,tick)
            WHERE receiver_uid IS NOT NULL;
        CREATE INDEX ix_momentum_timeline ON momentum_events(archive_id,tick,sequence_index);
        CREATE TABLE archive_event_indexes (
            archive_id INTEGER PRIMARY KEY REFERENCES archives(archive_id) ON DELETE CASCADE,
            indexer_version INTEGER NOT NULL,
            file_size INTEGER NOT NULL,
            modified_ticks INTEGER NOT NULL,
            event_count INTEGER NOT NULL CHECK(event_count >= 0),
            indexed_at INTEGER NOT NULL
        );
        ";
}
