using System.Text;
using FMMatchLens.Contracts;
using FMMatchLens.Plugin.Domain;

namespace FMMatchLens.Plugin.Services;

internal static class ArchivePlayerScouting
{
    internal static byte[]? Encode(Dictionary<uint, Dictionary<string, PlayerAttributeRange>>? players)
    {
        if (players is null) return null;
        using var payload = new MemoryStream();
        using var writer = new BinaryWriter(payload, Encoding.UTF8, leaveOpen: true);
        var observed = players.Where(p => p.Value.Count > 0).OrderBy(p => p.Key).ToArray();
        if (observed.Length == 0) return null;
        writer.Write(checked((byte)observed.Length));
        foreach (var (uid, attributes) in observed)
        {
            writer.Write(uid);
            writer.Write(checked((byte)attributes.Count));
            foreach (var (name, range) in attributes.OrderBy(a => a.Key, StringComparer.Ordinal))
            {
                ArchiveBinary.WriteString(writer, name);
                writer.Write(EncodeBound(range.Min, range.LowerReceived));
                writer.Write(EncodeBound(range.Max, range.UpperReceived));
            }
        }

        return payload.ToArray();
    }

    internal static Dictionary<uint, IReadOnlyDictionary<string, PlayerAttributeRange>> Decode(byte[] payload)
    {
        using var stream = new MemoryStream(payload, writable: false);
        using var reader = new BinaryReader(stream, Encoding.UTF8);
        var players = new Dictionary<uint, IReadOnlyDictionary<string, PlayerAttributeRange>>();
        var count = reader.ReadByte();
        for (var player = 0; player < count; player++)
        {
            var uid = reader.ReadUInt32();
            var attributes = new Dictionary<string, PlayerAttributeRange>(StringComparer.Ordinal);
            var attributeCount = reader.ReadByte();
            for (var attribute = 0; attribute < attributeCount; attribute++)
            {
                var name = ArchiveBinary.ReadString(reader);
                var lower = reader.ReadByte();
                var upper = reader.ReadByte();
                if (name.Length == 0 || lower > 21 || upper > 21 || (lower == 0 && upper == 0) ||
                    !attributes.TryAdd(name, new PlayerAttributeRange(
                        lower >= 2 ? lower - 1 : null, upper >= 2 ? upper - 1 : null, lower != 0, upper != 0)))
                    throw new ArchiveFormatException("invalid_scouting_attribute", "Invalid or duplicate scouting attribute.");
            }
            if (uid == 0 || attributeCount == 0 || !players.TryAdd(uid, attributes))
                throw new ArchiveFormatException("invalid_scouting_player", "Invalid or duplicate scouting player.");
        }
        if (stream.Position != stream.Length)
            throw new ArchiveFormatException("trailing_data", "Scouting metadata contains trailing bytes.");
        return players;
    }

    internal static RealtimeMatchMetadata Apply<T>(RealtimeMatchMetadata metadata, IReadOnlyDictionary<uint, T> ranges)
        where T : IReadOnlyDictionary<string, PlayerAttributeRange>
    {
        if (!metadata.Players.Any(player => player.Uid is { } uid && ranges.TryGetValue(uid, out var attributes) &&
            !ReferenceEquals(player.AttributeRanges, attributes))) return metadata;
        return metadata with
        {
            Players = metadata.Players.Select(player => player.Uid is { } uid && ranges.TryGetValue(uid, out var attributes)
                ? player with { AttributeRanges = attributes }
                : player).ToArray()
        };
    }

    private static byte EncodeBound(int? value, bool received)
    {
        if (value is < 1 or > 20 || (!received && value.HasValue))
            throw new InvalidDataException("Scouting bounds must be between 1 and 20 when available.");
        return !received ? (byte)0 : (byte)(value.GetValueOrDefault() + 1);
    }
}
