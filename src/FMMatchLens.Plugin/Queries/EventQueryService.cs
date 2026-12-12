using FMMatchLens.Contracts;
using FMMatchLens.Plugin.Domain;
using Side = FMMatchLens.Contracts.TeamSide;

namespace FMMatchLens.Plugin.Queries;

internal sealed class FrozenEventFilter
{
    private readonly FrozenSelection _players;
    private readonly HashSet<int>? _types;
    public string Key { get; }
    public FrozenEventFilter(EventFilter? filter)
    {
        if (filter?.EventTypes?.Count > 256) throw new ArgumentOutOfRangeException(nameof(filter));
        _players = new(filter?.Selection);
        _types = filter?.EventTypes?.ToHashSet();
        Key = _players.Key + ":" + (_types == null ? "*" : string.Join(",", _types.OrderBy(t => t)));
    }

    public bool Matches(NativeMomentumEventData e) =>
        (_types == null || _types.Contains(e.EventType)) &&
        (_players.Matches((Side)e.Team, e.PlayerId) || _players.Matches((Side)e.Team, e.ReceiverPlayerId));
}

internal sealed partial class MatchView
{
    public EventQueryService Events { get; } = new();
}

internal sealed class EventQueryService
{
    // Filters decide membership, never the contents of an upsert. Share the
    // immutable payload across subscribers and page reads of the same view.
    private readonly Dictionary<(long Sequence, bool Included), MatchEventNotification> _cache = new();
    private readonly Queue<(long Sequence, bool Included)> _order = new();

    public static ReadPage<MatchEventNotification> Read(ReadLease lease, EventQuery query, FrozenEventFilter filter,
        PageCursor? cursor, CancellationToken token, int maxLimit = 256, Func<MatchEventNotification, bool>? accept = null)
    {
        if (!Enum.IsDefined(query.Stream) || query.Limit < 1 || query.Limit > maxLimit)
            throw new ArgumentOutOfRangeException(nameof(query));
        bool snapshot = query.Stream == EventStream.Snapshot;
        var ordinals = snapshot ? lease.LatestEventOrdinals(token) : null;
        var through = lease.View.Head.Version.EventSequence;
        int end = ordinals?.Length ?? through;
        var updatesKey = "updates:" + filter.Key;
        var key = snapshot ? "events:" + filter.Key : updatesKey;
        int next = lease.Start(cursor, key, end, !snapshot);
        var page = new List<MatchEventNotification>(query.Limit);
        // An empty filtered page may still have a continuation. Advance only
        // over inspected entries, even when the requested filter matches none.
        var budget = 4096;
        while (next < end && page.Count < query.Limit && budget-- > 0)
        {
            token.ThrowIfCancellationRequested();
            var change = lease.Session.Events[ordinals?[next] ?? next];
            if (lease.View.Events.Project(lease.Session.Id, change, filter, snapshot) is { } item)
            {
                if (accept != null && !accept(item)) break;
                page.Add(item);
            }
            ++next;
        }
        return lease.Page(page, next, end, key, updatesKey, through);
    }

    public MatchEventNotification? Project(string sessionId, EventChange change, FrozenEventFilter filter,
        bool snapshot = false)
    {
        var u = change.Update;
        var e = u.Event;
        var included = filter.Matches(e);
        if (!included && (snapshot || change.Previous is not { } old || !filter.Matches(old))) return null;
        var key = (u.UpdateSequence, included);
        lock (_cache)
        {
            if (_cache.TryGetValue(key, out var known)) return known;
            if (_order.Count == 256) _cache.Remove(_order.Dequeue());
            var item = Notification(sessionId, change, included);
            _cache.Add(key, item);
            _order.Enqueue(key);
            return item;
        }
    }

    private static MatchEventNotification Notification(string sessionId, EventChange change, bool included)
    {
        var u = change.Update;
        var e = u.Event;
        return new(sessionId, u.UpdateSequence, e.SequenceIndex, u.Revision,
            included ? EventNotificationKind.Upsert : EventNotificationKind.RemovedFromScope,
            included ? Project(e) : null, change.ObservedTick);
    }

    internal static MatchEvent Project(NativeMomentumEventData e) => new(e.Tick, e.CompletionTick, (Side)e.Team, e.PlayerSlot, Id(e.PlayerId),
                e.ReceiverPlayerSlot, Id(e.ReceiverPlayerId), e.EventType, e.Flags,
                float.IsFinite(e.LateralPosition) && float.IsFinite(e.LongitudinalPosition)
                    ? new Position3(e.LateralPosition, e.LongitudinalPosition) : null,
                e.TrajectoryPoints is { Count: > 0 } points ? new(points.Where(p =>
                    float.IsFinite(p.LateralPosition) && float.IsFinite(p.LongitudinalPosition))
                    .Select(p => new Position3(p.LateralPosition, p.LongitudinalPosition))) : null);

    private static long? Id(long id) => id == 0 ? null : id;
}
