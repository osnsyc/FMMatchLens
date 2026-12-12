using FMMatchLens.Contracts;
using FMMatchLens.Plugin.Domain;
using Side = FMMatchLens.Contracts.TeamSide;

namespace FMMatchLens.Plugin.Queries;

internal sealed class FrozenEventFilter
{
    private readonly FrozenSelection _players;
    private readonly HashSet<int>? _types;
    public FrozenEventFilter(EventFilter? filter)
    {
        if (filter?.EventTypes?.Count > 256) throw new ArgumentOutOfRangeException(nameof(filter));
        _players = new(filter?.Selection);
        _types = filter?.EventTypes?.ToHashSet();
    }

    public bool Matches(NativeMomentumEventData e) =>
        (_types == null || _types.Contains(e.EventType)) &&
        (_players.Matches((Side)e.Team, e.PlayerId) || _players.Matches((Side)e.Team, e.ReceiverPlayerId));
}

internal static partial class EventQueryService
{
    public static MatchEventNotification? Project(string sessionId, EventChange change, FrozenEventFilter filter,
        bool snapshot = false)
    {
        var u = change.Update;
        var e = u.Event;
        var included = filter.Matches(e);
        if (!included && (snapshot || change.Previous is not { } old || !filter.Matches(old))) return null;
        return new(sessionId, u.UpdateSequence, e.SequenceIndex, u.Revision,
            included ? EventNotificationKind.Upsert : EventNotificationKind.RemovedFromScope,
            included ? new(e.Tick, e.CompletionTick, (Side)e.Team, e.PlayerSlot, Id(e.PlayerId),
                e.ReceiverPlayerSlot, Id(e.ReceiverPlayerId), e.EventType, e.Flags,
                float.IsFinite(e.LateralPosition) && float.IsFinite(e.LongitudinalPosition)
                    ? new Position3(e.LateralPosition, e.LongitudinalPosition) : null,
                e.TrajectoryPoints is { Count: > 0 } points ? new(points.Where(p =>
                    float.IsFinite(p.LateralPosition) && float.IsFinite(p.LongitudinalPosition))
                    .Select(p => new Position3(p.LateralPosition, p.LongitudinalPosition))) : null) : null,
            change.ObservedTick);
    }

    private static long? Id(long id) => id == 0 ? null : id;
}
