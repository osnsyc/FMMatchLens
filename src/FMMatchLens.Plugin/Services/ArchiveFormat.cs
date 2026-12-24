using System.Text;

namespace FMMatchLens.Plugin.Services;

internal enum ArchiveCompression : byte
{
    None = 0,
    Deflate = 1
}

internal sealed record ArchiveWriteOptions(
    ArchiveCompression Compression,
    int ChunkTicks,
    int MaxChunkLatencyMilliseconds,
    int QueueCapacity)
{
    public static ArchiveWriteOptions Default { get; } = new(
        ArchiveCompression.Deflate,
        128,
        1_000,
        8);
}

internal static class ArchiveWireFormat
{
    internal static readonly byte[] Magic = Encoding.ASCII.GetBytes("FMLENS2\0");

    // The chunked archive format introduced by commit b28a3d2 is 2.1.
    // Momentum-event sequence/completion fields and trajectories define 2.2.
    // Team-manager metadata defines 2.3. Player birth date, nation UID, body
    // type, and guide value define 2.4. Pitch dimensions in metadata define 2.5.
    // Goalkeeper save breakdown fields, competition metadata, the fixed
    // 64-bit player-traits field, and first/second-half team shots define 2.6.
    // Static pre-match player match sharpness and season statistics, plus the
    // authoritative match shirt name/number, retained contract squad number,
    // quantized per-tick player speed/facing angle, and per-tick football XYZ
    // coordinates stored as integer centimeters, plus team icon foreground,
    // icon background, and goalkeeper shirt background colors (originally
    // misnamed as shirt colours), signed centimeter player
    // XY, integer-meter cumulative distance deltas, and separate distance/stats
    // change flags, optional speed/angle deltas with cyclic angle encoding,
    // VarUInt movement keyframes, and per-axis football change flags define
    // the 2.7 layout. The compact player-rating payload defines 2.8: rating-only
    // PlayerStats fields are byte-delta encoded while fields already present in
    // PlayerTickData are reused; per-player progressive passes are retained; raw
    // goals conceded, chances created, offsides, headers lost, possession lost,
    // presses attempted, presses won, shots outside the box, and sprints are retained in the compact vector;
    // rating events, IP/OOP RoleDuty, and total eligible duration
    // let the frontend reconstruct classification durations along the timeline;
    // raw per-team W04/W05 context candidates are byte-delta encoded;
    // match-level inputs are change-masked; the active 6700 baseline, both
    // per-team +0x2A48 background inputs are stored once per archive. Role-to-
    // category mappings and observed coefficients are frontend interpretation
    // rules and are not stored in the archive.
    // The file-header version is the sole authority for payload decoding; do not
    // add an independent version byte inside ArchiveFrameCodec payloads.
    internal const ushort StructureMajor = 2;
    internal const ushort FirstSupportedStructureMinor = 1;
    // 2.9 adds kit metadata. 2.10 appends tactical state tails: legacy JSON (2)
    // or binary deltas (3) with bounded dictionaries scoped to each chunk.
    // 2.11 adds the one-time terminal POM UID metadata extension.
    // 2.12 sources condition/sharpness from match UI inputs and adds per-frame
    // morale (player field bit 43). Earlier 2.x payload layouts remain readable.
    // 2.13 adds nullable fixture stage/round/leg names and match-context deltas.
    // 2.14 stores venue dimensions only in match metadata, never in frame blocks.
    // 2.15 expands team/player statistics masks and season metadata.
    // 2.16 adds player scouting metadata with UI transfer value and wage text, and attribute bounds.
    // 2.17 adds the per-team applied tactical tweak list to tactical deltas.
    // 2.18 replaces the legacy period index with MatchPeriod and adds ExecutedStage.
    internal const ushort StructureMinor = 18;
    internal const byte Legacy21BlockStructure = 1;
    internal const byte Legacy21FramePayloadMarker = 1;
}

internal sealed class ArchiveFormatException : IOException
{
    public ArchiveFormatException(string code, string message) : base(message)
    {
        Code = code;
    }

    public string Code { get; }
}
