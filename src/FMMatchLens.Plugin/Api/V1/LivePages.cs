using System.Collections.Specialized;
using System.Globalization;
using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using FMMatchLens.Contracts;
using FMMatchLens.Plugin.Queries;
using FMMatchLens.Plugin.Services;

namespace FMMatchLens.Plugin.Api.V1;

internal sealed partial class ApiServer
{
    [JsonConverter(typeof(EncodedRowConverter))]
    private sealed record EncodedRow(byte[] Bytes);

    private sealed class EncodedRowConverter : JsonConverter<EncodedRow>
    {
        public override EncodedRow Read(ref Utf8JsonReader reader, Type type, JsonSerializerOptions options)
            => throw new NotSupportedException();
        public override void Write(Utf8JsonWriter writer, EncodedRow value, JsonSerializerOptions options)
            => writer.WriteRawValue(value.Bytes, skipInputValidation: true);
    }

    private sealed class PageBuilder(ApiServer api, ReadLease lease)
    {
        private readonly List<EncodedRow> _items = new();
        private int _count;
        private int _length = 1024; // reserve the envelope and opaque cursors

        public bool Append(object row)
        {
            var bytes = Encode(row);
            if (bytes == null) return false;
            _items.Add(new(bytes));
            return true;
        }

        public byte[]? Encode(object row)
        {
            var bytes = JsonSerializer.SerializeToUtf8Bytes(row, Json);
            if (_count > 0 && _length + bytes.Length + 1 > api._options.PageBytes) return null;
            if (bytes.Length > api._options.ItemBytes)
            {
                if (bytes.Length > 32 * 1024 * 1024) throw new ApiFault(413, "item_too_large");
                var parts = bytes.Chunk(524288).Select(chunk =>
                    api._parts.Add(lease.Session.Id, api.Now, chunk)).ToArray();
                bytes = JsonSerializer.SerializeToUtf8Bytes(new { parts, length = bytes.Length }, Json);
                _length = int.MaxValue / 2;
            }
            else
            {
                _length += bytes.Length + 1;
            }
            _count++;
            return bytes;
        }

        public string? Wrap(PageCursor? value) => value == null ? null : api._cursors.Add(lease.Session.Id, api.Now, value);

        public object Finish(PageCursor? next, PageCursor? resume)
        {
            return new { through = lease.View.Status, items = _items, hasMore = next != null,
                nextCursor = Wrap(next), resumeCursor = Wrap(resume) };
        }
    }

    private async Task Frames(HttpListenerContext context, ReadLease lease, NameValueCollection q, FrozenSelection selection,
        PageCursor? cursor, CancellationToken ct)
    {
        var window = q["fromTick"] != null || q["toTick"] != null || q["stride"] != null;
        var profile = q["profile"] ?? "full";
        var analysis = profile == "analysis" && _options.Analysis;
        if (!analysis && profile is not ("full" or "motion")) throw new ApiFault(400, "invalid_profile");
        var query = new FrameQuery
        {
            Stream = window ? FrameStream.Window : FrameStream.Changes,
            FromTick = Number(q, "fromTick", 0, 0, int.MaxValue), ToTick = Number(q, "toTick", int.MaxValue, 0, int.MaxValue),
            Stride = Number(q, "stride", 1, 1, 1000), Limit = Number(q, "limit", 64, 1, MaxFrames)
        };
        var page = HistoryQueryService.Select(lease, query, selection, cursor, profile, ct, MaxFrames);
        var output = new PageBuilder(this, lease);
        // Each page starts with an independent baseline, including resumed reads and windows.
        FMMatchLens.Plugin.Domain.RealtimeTickFrame? previous = null;
        int offset = 0;
        var nextCursor = page.NextCursor;
        var resumeCursor = !window && nextCursor is { } next
            ? new PageCursor(lease.Token, next.Query, next.Offset, true) : page.ResumeCursor;
        using var stream = new JsonResponseStream(context, _compression);
        if (!stream.IsAcceptable) { await stream.CompleteAsync(ct); return; }
        bool started = false;
        try
        {
            foreach (var item in page.Items)
            {
                ct.ThrowIfCancellationRequested();
                var change = item.Change;
                var frame = change.Frame;
                if (!selection.Unfiltered) frame = frame with { Players = frame.Players.Where(selection.Player).ToArray() };
                var operation = window ? "window" : change.ReplaceTail ? "replaceTail" : "append";
                var status = MatchView.ToStatus(change.Version, LensAvailability.Ready);
                object payload = profile == "motion"
                    ? MatchView.ProjectMotion(frame, MatchView.Stamp(frame, status), frame.Players)
                    : frame.ToWireFrame(analysis ? previous : null);
                var row = new { operation, status.FrameRevision, status.EventSequence, status.MetadataRevision,
                    status.TacticsRevision, replacesRevision = !window && change.ReplaceTail ? status.FrameRevision - 1 : (long?)null,
                    change.MissingTicksBefore, frame = payload };
                var bytes = output.Encode(row);
                if (bytes == null)
                {
                    nextCursor = new(lease.Token, item.Key, offset, false);
                    resumeCursor = window ? null : new(lease.Token, item.Key, offset, true);
                    break;
                }
                if (!started)
                {
                    await StartFramePage(stream, lease, ct);
                    started = true;
                }
                else await stream.WriteAsync(Encoding.UTF8.GetBytes(","), ct);
                await stream.WriteAsync(bytes, ct);
                previous = frame;
                offset = item.Next;
            }
            if (!started) await StartFramePage(stream, lease, ct);
            var footer = JsonSerializer.SerializeToUtf8Bytes(new { hasMore = nextCursor != null,
                nextCursor = output.Wrap(nextCursor), resumeCursor = output.Wrap(resumeCursor) }, Json);
            await stream.WriteAsync(Encoding.UTF8.GetBytes("],"), ct);
            await stream.WriteAsync(footer.AsMemory(1), ct);
            await stream.CompleteAsync(ct);
        }
        catch
        {
            // A streamed response cannot be replaced with a problem envelope after its first row.
            if (started) context.Response.Abort();
            throw;
        }
    }

    private static async Task StartFramePage(JsonResponseStream stream, ReadLease lease, CancellationToken ct)
    {
        await stream.WriteAsync(Encoding.UTF8.GetBytes("{\"through\":"), ct);
        await stream.WriteAsync(JsonSerializer.SerializeToUtf8Bytes(lease.View.Status, Json), ct);
        await stream.WriteAsync(Encoding.UTF8.GetBytes(",\"items\":["), ct);
    }

    private object Events(ReadLease lease, NameValueCollection q, bool updates,
        PlayerSelection players, PageCursor? cursor, CancellationToken ct)
    {
        var filter = new FrozenEventFilter(new()
        {
            Selection = players, EventTypes = ListOf(q["eventTypes"], 256)?.Select(s =>
                int.Parse(s, NumberStyles.None, CultureInfo.InvariantCulture)).ToArray()
        });
        var query = new EventQuery { Stream = updates ? EventStream.Updates : EventStream.Snapshot,
            Limit = Number(q, "limit", 200, 1, 1000) };
        var output = new PageBuilder(this, lease);
        var page = EventQueryService.Read(lease, query, filter, cursor, ct, 1000, output.Append);
        return output.Finish(page.NextCursor, page.ResumeCursor);
    }
}
