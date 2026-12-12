using System.Collections.Specialized;
using System.Globalization;
using System.Text.Json;
using FMMatchLens.Contracts;
using FMMatchLens.Plugin.Queries;

namespace FMMatchLens.Plugin.Api.V1;

internal sealed partial class ApiServer
{
    private sealed class PageBuilder(ApiServer api, ReadLease lease)
    {
        private readonly List<JsonElement> _items = new();
        private int _length = 1024; // reserve the envelope and opaque cursors

        public bool Append(object row)
        {
            var bytes = JsonSerializer.SerializeToUtf8Bytes(row, Json);
            if (_items.Count > 0 && _length + bytes.Length + 1 > api._options.PageBytes) return false;
            if (bytes.Length > api._options.ItemBytes)
            {
                if (bytes.Length > 32 * 1024 * 1024) throw new ApiFault(413, "item_too_large");
                var parts = bytes.Chunk(524288).Select(chunk =>
                    api._parts.Add(lease.Session.Id, api.Now, chunk)).ToArray();
                _items.Add(JsonSerializer.SerializeToElement(new { parts, length = bytes.Length }));
                _length = int.MaxValue / 2;
            }
            else
            {
                _items.Add(JsonSerializer.Deserialize<JsonElement>(bytes));
                _length += bytes.Length + 1;
            }
            return true;
        }

        public object Finish(PageCursor? next, PageCursor? resume)
        {
            string? Wrap(PageCursor? value) => value == null ? null : api._cursors.Add(lease.Session.Id, api.Now, value);
            return new { through = lease.View.Status, items = _items, hasMore = next != null,
                nextCursor = Wrap(next), resumeCursor = Wrap(resume) };
        }
    }

    private object Frames(ReadLease lease, NameValueCollection q, FrozenSelection selection,
        PageCursor? cursor, CancellationToken ct)
    {
        var window = q["fromTick"] != null || q["toTick"] != null || q["stride"] != null;
        var profile = q["profile"] ?? "full";
        var encoder = profile == "analysis" && _options.Analysis ? new AnalysisEncoder() : null;
        if (encoder == null && profile is not ("full" or "motion")) throw new ApiFault(400, "invalid_profile");
        var query = new FrameQuery
        {
            Stream = window ? FrameStream.Window : FrameStream.Changes,
            FromTick = Number(q, "fromTick", 0, 0, int.MaxValue), ToTick = Number(q, "toTick", int.MaxValue, 0, int.MaxValue),
            Stride = Number(q, "stride", 1, 1, 1000), Limit = Number(q, "limit", 64, 1, 256)
        };
        var page = HistoryQueryService.Select(lease, query, selection, cursor, profile, ct);
        var output = new PageBuilder(this, lease);
        int offset = 0;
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
                : frame.ToWireFrame();
            if (encoder != null) payload = encoder.Encode(payload, status.FrameRevision);
            var row = new { operation, status.FrameRevision, status.EventSequence, status.MetadataRevision,
                status.TacticsRevision, replacesRevision = !window && change.ReplaceTail ? status.FrameRevision - 1 : (long?)null,
                change.MissingTicksBefore, frame = payload };
            if (!output.Append(row)) return output.Finish(new(lease.Token, item.Key, offset, false),
                window ? null : new(lease.Token, item.Key, offset, true));
            offset = item.Next;
        }
        // A long catch-up may outlive its frozen view. Resume from the last fully applied page.
        var resume = !window && page.NextCursor is { } next
            ? new PageCursor(lease.Token, next.Query, next.Offset, true) : page.ResumeCursor;
        return output.Finish(page.NextCursor, resume);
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
