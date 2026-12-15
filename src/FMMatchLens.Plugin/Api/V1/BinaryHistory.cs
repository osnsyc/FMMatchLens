using System.Collections.Specialized;
using System.Net;
using System.Text;
using System.Text.Json;
using FMMatchLens.Plugin.Domain;
using FMMatchLens.Plugin.Queries;
using FMMatchLens.Plugin.Services;

namespace FMMatchLens.Plugin.Api.V1;

internal sealed partial class ApiServer
{
    private sealed record BinaryFrame(RealtimeTickFrame Frame, int Offset);
    private sealed record BinaryBlock(byte[] Bytes, int CompressedLength);
    private readonly object _binaryGate = new();
    private string? _binarySession;
    private readonly Dictionary<(int First, int Last, int Stride), BinaryBlock> _binaryBlocks = new();
    private readonly Queue<(int First, int Last, int Stride)> _binaryOrder = new();
    private long _binaryBytes;
    private const long BinaryCacheBytes = 64 * 1024 * 1024;
    private const int BinaryChunkFrames = 128;

    private BinaryBlock EncodeBlock(SessionIndex session, BinaryFrame[] frames, int stride, bool cache)
    {
        lock (_binaryGate)
        {
            if (_binarySession != session.Id)
            {
                _binarySession = session.Id;
                _binaryBlocks.Clear();
                _binaryOrder.Clear();
                _binaryBytes = 0;
            }
            var key = (frames[0].Offset, frames[^1].Offset, stride);
            if (_binaryBlocks.TryGetValue(key, out var found)) return found;
            var values = frames.Select(row => row.Frame).ToArray();
            var raw = ArchiveFrameCodec.Encode(values);
            var compressed = ArchiveWriter.Compress(raw, ArchiveCompression.Deflate);
            if (raw.Length > ArchiveWriter.MaxUncompressedChunkBytes || compressed.Length > ArchiveWriter.MaxCompressedChunkBytes)
                throw new ApiFault(413, "history_chunk_too_large");
            using var stream = new MemoryStream();
            using (var writer = new BinaryWriter(stream, Encoding.UTF8, leaveOpen: true))
                ArchiveWriter.WriteChunk(writer, values, raw, compressed, ArchiveCompression.Deflate);
            var block = new BinaryBlock(stream.ToArray(), compressed.Length);
            if (cache && block.Bytes.Length <= BinaryCacheBytes)
            {
                while (_binaryBytes + block.Bytes.Length > BinaryCacheBytes && _binaryOrder.Count > 0)
                {
                    var oldest = _binaryOrder.Dequeue();
                    _binaryBytes -= _binaryBlocks[oldest].Bytes.Length;
                    _binaryBlocks.Remove(oldest);
                }
                _binaryBlocks.Add(key, block);
                _binaryOrder.Enqueue(key);
                _binaryBytes += block.Bytes.Length;
            }
            return block;
        }
    }

    private async Task BinaryHistory(HttpListenerContext context, ReadLease lease, NameValueCollection query, CancellationToken ct)
    {
        var profile = query["profile"] ?? "full";
        if (profile != "full" && !(profile == "analysis" && _options.Analysis)) throw new ApiFault(400, "invalid_profile");
        var window = query["fromTick"] != null || query["toTick"] != null || query["stride"] != null;
        var from = Number(query, "fromTick", 0, 0, int.MaxValue);
        var to = Number(query, "toTick", int.MaxValue, from, int.MaxValue);
        var stride = Number(query, "stride", 1, 1, 1000);
        var head = lease.View.Head;
        var rows = new List<BinaryFrame>();
        int offset = 0, selected = 0;
        for (int next = 0; next < head.Version.FrameRevision;)
        {
            ct.ThrowIfCancellationRequested();
            var change = lease.Session.Frames[next++];
            while (next < head.Version.FrameRevision && lease.Session.Frames[next].ReplaceTail)
                change = lease.Session.Frames[next++];
            // The mutable tick travels through JSON changes, including all of its replacements.
            if (!window && change.Frame.Tick == head.Frame?.Tick) break;
            if (!window) offset = next;
            if (change.Frame.Tick < from || change.Frame.Tick > to) continue;
            if (selected++ % stride != 0) continue;
            rows.Add(new(change.Frame, next));
        }
        var metadata = head.Metadata ?? new RealtimeMatchMetadata(head.Version.MatchId!, 0, -1,
            new(null, null, "Home", null, null, null, null), new(null, null, "Away", null, null, null, null), []);
        using var prefix = new MemoryStream();
        using (var writer = new BinaryWriter(prefix, Encoding.UTF8, leaveOpen: true))
        {
            writer.Write(ArchiveWriter.EncodeHeader(head.Version.MatchId!, metadata.StartedUnixMilliseconds, ArchiveWriteOptions.Default));
            ArchiveBinary.WriteLengthPrefixedRecord(writer, ArchiveWriter.MetadataRecord, ArchiveMetadataCodec.Encode(metadata, 1));
            var model = rows.Select(row => row.Frame.RatingResearch).FirstOrDefault(value => value != null);
            if (model != null) ArchiveBinary.WriteLengthPrefixedRecord(writer, ArchiveWriter.RatingModelMetadataRecord,
                ArchiveFrameCodec.EncodeRatingModelMetadata(new(model.ActiveBaseline, model.HomeBackgroundInput, model.AwayBackgroundInput)));
        }
        var response = context.Response;
        response.ContentType = "application/vnd.fmmatchlens.archive";
        response.SendChunked = true;
        response.Headers["X-FMMatchLens-Through"] = JsonSerializer.Serialize(lease.View.Status, Json);
        response.Headers["X-FMMatchLens-Frame-Count"] = rows.Count.ToString(System.Globalization.CultureInfo.InvariantCulture);
        response.Headers["X-FMMatchLens-Frame-Revision"] = (window ? head.Version.FrameRevision : offset).ToString(System.Globalization.CultureInfo.InvariantCulture);
        if (!window) response.Headers["X-FMMatchLens-Resume"] = _cursors.Add(lease.Session.Id, Now,
            HistoryQueryService.Resume(lease, profile, offset));
        var output = response.OutputStream;
        try
        {
            await output.WriteAsync(prefix.ToArray(), ct);
            long position = prefix.Length;
            var index = new List<ArchiveBlockIndexEntry>();
            foreach (var frames in rows.Chunk(BinaryChunkFrames))
            {
                ct.ThrowIfCancellationRequested();
                var block = EncodeBlock(lease.Session, frames, stride, frames[^1].Frame.Tick < head.Frame?.Tick);
                index.Add(new(frames[0].Frame.Tick, frames[^1].Frame.Tick, position, block.CompressedLength, frames.Length));
                await output.WriteAsync(block.Bytes, ct);
                position += block.Bytes.Length;
            }
            using var tail = new MemoryStream();
            using (var writer = new BinaryWriter(tail, Encoding.UTF8, leaveOpen: true))
            {
                var last = rows.LastOrDefault()?.Frame;
                ArchiveBinary.WriteLengthPrefixedRecord(writer, ArchiveWriter.FinalIndexRecord,
                    ArchiveWriter.EncodeFinalIndex(index, rows.Count, rows.FirstOrDefault()?.Frame.Tick ?? -1,
                        last?.Tick ?? -1, last?.Home.Goals ?? 0, last?.Away.Goals ?? 0));
            }
            await output.WriteAsync(tail.ToArray(), ct);
            response.Close();
        }
        catch { response.Abort(); throw; }
    }
}
