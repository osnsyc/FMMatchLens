using FMMatchLens.Plugin.Memory;
using FMMatchLens.Plugin.Domain;

namespace FMMatchLens.Plugin.Services;

internal static partial class ArchiveFrameCodec
{
    // Event-only mode creates no player/rating/tactical/replay objects. The optional
    // final-block preview reuses player statistics and emits one compact projection.
    // Unrelated payloads retain structural validation; full replay decoding remains
    // responsible for their semantic validation.
    internal static (int First, int Last, RealtimeTickFrame? Preview, float HalfWidth, float HalfLength) DecodeEvents(byte[] payload, int count, ushort minor,
        MomentumEventAccumulator events, bool preview = false)
    {
        if (minor < 2 || minor > ArchiveWireFormat.StructureMinor || count is < 1 or > MaxFramesPerChunk)
            throw new ArchiveFormatException("unsupported_archive_structure", "Unsupported event chunk layout.");
        using var stream = new MemoryStream(payload, false);
        using var r = new BinaryReader(stream);
        int tick = 0, first = 0, players = 0, eventCount = 0, momentumCount = 0, rollingCount = 0;
        var ratingCounts = new int[256];
        var playerStates = preview ? new PlayerTickData[256] : Array.Empty<PlayerTickData>();
        TeamTickData? home = null, away = null;
        long sequence = 0, captured = 0;
        int display = 0, period = 0;
        byte? matchPeriod = null, executedStage = null;
        var hasMatchPeriod = minor >= 18;
        float halfWidth = 0, halfLength = 0;
        var playerFields = minor >= 15 ? CompactPlayerFields : minor >= 12 ? Version212PlayerFields & ~DistanceField : minor >= 8 ? Version28CompactPlayerFields
            : minor >= 7 ? Version27CompactPlayerFields : minor >= 6 ? Version27PlayerFields : LegacyPlayerFields;
        for (var frame = 0; frame < count; frame++)
        {
            var flags = r.ReadByte();
            if ((flags & ~(minor >= 14 ? 29 : minor >= 7 ? 31 : 3)) != 0 ||
                (frame == 0 && (flags & (minor >= 14 ? 1 : 3)) != (minor >= 14 ? 1 : 3)))
                throw new ArchiveFormatException("invalid_frame", "Invalid event extraction keyframe/flags.");
            sequence = checked(sequence + ArchiveBinary.ReadVarInt64(r));
            tick = checked(tick + (int)ArchiveBinary.ReadVarInt64(r));
            if (frame == 0) first = tick;
            display = checked(display + (int)ArchiveBinary.ReadVarInt64(r));
            captured = checked(captured + ArchiveBinary.ReadVarInt64(r));
            if (!hasMatchPeriod) period = checked(period + (int)ArchiveBinary.ReadVarInt64(r));
            (matchPeriod, executedStage) = ReadMatchProgress(r, minor, matchPeriod, executedStage);
            if (r.ReadByte() > 2) throw new ArchiveFormatException("invalid_team", "Invalid possession.");
            ArchiveBinary.ReadVarUInt64(r, 5);
            if (minor >= 7) for (var bit = 2; bit <= 4; bit++) if ((flags & (1 << bit)) != 0) ArchiveBinary.ReadVarInt64(r);
            if ((flags & PitchChangedFlag) != 0)
            {
                halfWidth = r.ReadSingle(); halfLength = r.ReadSingle(); ValidatePitch(halfWidth, halfLength);
            }
            if (preview)
            {
                home = ReadTeamDelta(r, home, minor >= 6 ? AllTeamFields : LegacyTeamFields, minor);
                away = ReadTeamDelta(r, away, minor >= 6 ? AllTeamFields : LegacyTeamFields, minor);
            }
            else
            {
                SkipMaskValues(r, minor >= 6 ? AllTeamFields : LegacyTeamFields);
                if (minor >= 15) SkipMaskValues(r, AllTeamStatisticsFields);
                SkipMaskValues(r, minor >= 6 ? AllTeamFields : LegacyTeamFields);
                if (minor >= 15) SkipMaskValues(r, AllTeamStatisticsFields);
            }
            if ((flags & RosterResetFlag) != 0)
            {
                players = checked((int)ArchiveBinary.ReadVarUInt64(r, 5));
                if (players > 255) throw new ArchiveFormatException("invalid_count", "Too many players.");
                var slots = new HashSet<int>();
                for (var i = 0; i < players; i++)
                {
                    if (preview)
                    {
                        playerStates[i] = ReadFullPlayer(r, halfWidth, halfLength, playerFields, minor >= 7);
                        if (!slots.Add(playerStates[i].Slot)) throw new ArchiveFormatException("duplicate_slot", "Duplicate player slot.");
                        continue;
                    }
                    var slot = checked((int)ArchiveBinary.ReadVarUInt64(r, 5));
                    if (!slots.Add(slot)) throw new ArchiveFormatException("duplicate_slot", "Duplicate player slot.");
                    ArchiveBinary.ReadVarInt64(r);
                    if (r.ReadByte() > 1) throw new ArchiveFormatException("invalid_team", "Invalid player team.");
                    Skip(r, 4);
                    if (minor >= 7)
                    {
                        if (ArchiveBinary.ReadVarUInt64(r) > ushort.MaxValue || ArchiveBinary.ReadVarUInt64(r) > UnknownAngle)
                            throw new ArchiveFormatException("invalid_movement", "Invalid movement.");
                    }
                    SkipPlayerValues(r, playerFields);
                    if (minor >= 7) ArchiveBinary.ReadVarInt64(r);
                }
            }
            else for (var i = 0; i < players; i++)
            {
                ArchiveBinary.ReadVarInt64(r); ArchiveBinary.ReadVarInt64(r);
                var pf = minor >= 7 ? r.ReadByte() : StatsChangedFlag;
                if ((pf & ~15) != 0) throw new ArchiveFormatException("unknown_player_flag", "Invalid player flags.");
                if ((pf & SpeedChangedFlag) != 0) ArchiveBinary.ReadVarInt64(r);
                if ((pf & AngleChangedFlag) != 0) ArchiveBinary.ReadVarInt64(r);
                if ((pf & StatsChangedFlag) != 0)
                {
                    var mask = ArchiveBinary.ReadVarUInt64(r);
                    if ((mask & ~playerFields) != 0) throw new ArchiveFormatException("unknown_player_field", "Invalid player fields.");
                    if (preview) playerStates[i] = ReadPlayerFields(r, playerStates[i], mask);
                    else SkipPlayerValues(r, mask);
                }
                if ((pf & DistanceChangedFlag) != 0)
                {
                    if (preview) playerStates[i] = playerStates[i] with { DistanceM = ArchiveBinary.ReadDistanceDelta(r, playerStates[i].DistanceM) };
                    else ArchiveBinary.ReadVarInt64(r);
                }
            }
            var (common, tail) = Tail(r, eventCount); eventCount = common + tail;
            for (var i = 0; i < tail; i++) events.Observe(tick, ReadEvent(r, minor));
            momentumCount = SkipMomentum(r, momentumCount);
            rollingCount = SkipMomentum(r, rollingCount);
            if (minor >= 8 && r.ReadBoolean())
            {
                var matchMask = ArchiveBinary.ReadVarUInt64(r);
                if ((matchMask & ~(hasMatchPeriod ? 5UL : 7UL)) != 0)
                    throw new ArchiveFormatException("invalid_rating_research", "Invalid rating mask.");
                if ((matchMask & 1) != 0) ArchiveBinary.ReadVarUInt64(r, 5);
                if ((matchMask & 2) != 0) r.ReadByte();
                if ((matchMask & 4) != 0) r.ReadByte();
                for (var i = 0; i < players; i++)
                {
                    var mask = ArchiveBinary.ReadVarUInt64(r);
                    if ((mask & ~AllRatingPlayerFields) != 0) throw new ArchiveFormatException("invalid_rating_research", "Invalid rating player mask.");
                    if ((mask & 1) != 0)
                    {
                        var stats = ArchiveBinary.ReadVarUInt64(r);
                        if ((stats >> RatingStatsInputSize) != 0) throw new ArchiveFormatException("invalid_rating_research", "Invalid rating stats mask.");
                        Skip(r, System.Numerics.BitOperations.PopCount(stats));
                    }
                    for (var bit = 1; bit <= 22; bit++) if ((mask & (1UL << bit)) != 0)
                    {
                        if (bit == 18)
                        {
                            var t = Tail(r, ratingCounts[i]); ratingCounts[i] = t.Common + t.Tail;
                            Skip(r, checked(t.Tail * Offsets.RatingEvent.Size));
                        }
                        else if (bit is 1 or 2 or 9 or 11 or 13 or 16) ArchiveBinary.ReadVarUInt64(r);
                        else r.ReadByte();
                    }
                }
            }
            if (minor >= 10)
            {
                var marker = r.ReadByte();
                if (marker == 2) Skip(r, ArchiveBinary.ReadVarUInt64(r, 5), 1_048_576);
                else if (marker == 3) Skip(r, ArchiveBinary.ReadVarUInt64(r, 5), 1_048_576);
                else if (marker > 3 || (marker == 0 && frame == 0))
                    throw new ArchiveFormatException("invalid_tactics", "Invalid tactical marker.");
            }

        }
        if (stream.Position != stream.Length) throw new ArchiveFormatException("trailing_data", "Trailing event chunk data.");
        // This projection is for the compact database preview only, never replay.
        var projection = preview ? new RealtimeTickFrame(sequence, string.Empty, tick, display, period, captured,
            null, null, 0, 0, 0, halfWidth, halfLength, Array.Empty<NativeMomentumEventData>(),
            Array.Empty<MomentumTickData>(), Array.Empty<MomentumTickData>(), home.GetValueOrDefault(), away.GetValueOrDefault(),
            playerStates.Take(players).ToArray())
            { MatchPeriod = matchPeriod, ExecutedStage = executedStage } : null;
        return (first, tick, projection, halfWidth, halfLength);
    }

    private static (byte? MatchPeriod, byte? ExecutedStage) ReadMatchProgress(BinaryReader reader, ushort minor,
        byte? previousPeriod, byte? previousStage)
    {
        if (minor < 18) return (null, null);
        var matchPeriod = checked((previousPeriod ?? -1) + ArchiveBinary.ReadVarInt64(reader));
        var executedStage = checked((previousStage ?? 0) + ArchiveBinary.ReadVarInt64(reader));
        if (matchPeriod is < -1 or > byte.MaxValue || executedStage is < 0 or > 5)
            throw new ArchiveFormatException("invalid_match_progress", "Invalid match period or executed stage.");
        return (matchPeriod < 0 ? null : (byte)matchPeriod, executedStage == 0 ? null : (byte)executedStage);
    }

    private static void Skip(BinaryReader r, ulong count, int maximum)
    {
        if (count > (ulong)maximum) throw new ArchiveFormatException("invalid_count", "Payload too large.");
        Skip(r, (int)count);
    }
    private static void Skip(BinaryReader r, int count)
    {
        if (count < 0 || count > r.BaseStream.Length - r.BaseStream.Position) throw new EndOfStreamException();
        r.BaseStream.Position += count;
    }
    private static (int Common, int Tail) Tail(BinaryReader r, int previous)
    {
        var common = checked((int)ArchiveBinary.ReadVarUInt64(r, 5));
        var tail = checked((int)ArchiveBinary.ReadVarUInt64(r, 5));
        if (common > previous || (long)common + tail > 65_536) throw new ArchiveFormatException("invalid_count", "Invalid tail.");
        return (common, tail);
    }
    private static int SkipMomentum(BinaryReader r, int previous)
    {
        var t = Tail(r, previous);
        for (var i = 0; i < t.Tail; i++) { r.ReadSingle(); for (var j = 0; j < 3; j++) ArchiveBinary.ReadVarUInt64(r); }
        return t.Common + t.Tail;
    }
    private static void SkipMaskValues(BinaryReader r, ulong supported)
    {
        var mask = ArchiveBinary.ReadVarUInt64(r);
        if ((mask & ~supported) != 0) throw new ArchiveFormatException("unknown_team_field", "Invalid team fields.");
        while (mask != 0) { ArchiveBinary.ReadVarUInt64(r); mask &= mask - 1; }
    }
    private static void SkipPlayerValues(BinaryReader r, ulong mask)
    {
        for (var bit = 0; bit < 44; bit++) if ((mask & (1UL << bit)) != 0)
        {
            if (bit is 1 or 2) r.ReadByte();
            else ArchiveBinary.ReadVarUInt64(r);
        }
        if ((mask & PlayerStatisticsField) != 0) SkipMaskValues(r, AllPlayerStatisticsFields);
    }
}
