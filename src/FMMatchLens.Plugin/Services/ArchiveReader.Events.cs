using System.Text;
using FMMatchLens.Plugin.Domain;

namespace FMMatchLens.Plugin.Services;

internal static partial class ArchiveReader
{
    internal static IReadOnlyList<LogicalMomentumEvent> ReadEvents(string path)
        => ReadEvents(path, out _, out _);

    internal static IReadOnlyList<LogicalMomentumEvent> ReadEvents(string path, out float? halfWidth, out float? halfLength)
    {
        float? width = null, length = null;
        RealtimeMatchMetadata? metadata = null;
        using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        var header = ReadHeader(stream);
        if (header.StructureMinor < 2) throw new InvalidDataException("Event indexing requires archive 2.2 or later.");
        using var reader = new BinaryReader(stream, Encoding.UTF8, true);
        var events = new MomentumEventAccumulator();
        var blocks = new List<BlockReference>();
        var ended = false;
        while (stream.Position < stream.Length)
        {
            var start = stream.Position;
            var kind = reader.ReadByte();
            if (kind == ArchiveWriter.ChunkRecord)
            {
                var block = ReadBlockReference(stream, reader, start, header.StructureMinor);
                blocks.Add(block);
                DecodeBlock(stream, block, header, null, events, onlyEvents: true, visitPitch: (w, l) =>
                {
                    if (w > 0 && l > 0) { width = w; length = l; }
                });
            }
            else
            {
                var bytes = ArchiveBinary.ReadLengthPrefixedPayload(reader,
                    kind == ArchiveWriter.EndRecord ? 64 : MaxMetadataBytes);
                // 2.14 moved venue dimensions out of frames. Decode metadata only
                // until the first valid venue, without a second summary scan.
                if (header.StructureMinor >= 14 && width is null)
                {
                    if (kind == ArchiveWriter.MetadataRecord)
                        metadata = ArchiveMetadataCodec.Decode(bytes, header.MatchId,
                            header.StartedUnixMilliseconds, header.StructureMinor).Metadata;
                    else if (kind == ArchiveWriter.MetadataDeltaRecord)
                    {
                        if (metadata is null) throw new InvalidDataException("Metadata delta has no full metadata base.");
                        metadata = ArchiveMetadataCodec.DecodeDelta(bytes, metadata, header.MatchId,
                            header.StartedUnixMilliseconds, header.StructureMinor).Metadata;
                    }
                    if (metadata?.HalfPitchWidth is > 0 && metadata.HalfPitchLength is > 0)
                    {
                        width = metadata.HalfPitchWidth;
                        length = metadata.HalfPitchLength;
                    }
                }
                if (kind == ArchiveWriter.FinalIndexRecord) ReadFinalIndex(bytes, blocks);
                if (kind == ArchiveWriter.EndRecord)
                {
                    if (bytes.Length != sizeof(long)) throw new InvalidDataException("Invalid archive end record.");
                    ended = true;
                    break;
                }
            }
        }
        if (!ended) throw new InvalidDataException("Event indexing requires a completed archive.");
        // Legacy metadata-only archives have no frame dimensions to collect.
        if (header.StructureMinor < 14 && width is null && TryScan(path, 0, null, 1, 0, false, out var scan))
        {
            width = scan.Metadata?.HalfPitchWidth;
            length = scan.Metadata?.HalfPitchLength;
        }
        halfWidth = width;
        halfLength = length;
        return events.Snapshot();
    }
}
