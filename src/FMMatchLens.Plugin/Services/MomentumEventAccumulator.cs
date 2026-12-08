using FMMatchLens.Plugin.Domain;

namespace FMMatchLens.Plugin.Services;

// Latest state only: archival indexing does not need live update history.
internal sealed class MomentumEventAccumulator
{
    private readonly Dictionary<int, LogicalMomentumEvent> _events = new();
    internal void Observe(int tick, NativeMomentumEventData e)
    {
        if (!_events.TryGetValue(e.SequenceIndex, out var prior))
            _events.Add(e.SequenceIndex, new(e.SequenceIndex, 0, tick, tick, e));
        else
        {
            if (!MomentumEventReconciler.IsPlausibleSameLogicalEvent(prior.Event, e))
                throw new InvalidDataException($"Momentum sequence collision: {e.SequenceIndex}.");
            var changed = !MomentumEventReconciler.SameSemanticContent(prior.Event, e);
            _events[e.SequenceIndex] = prior with { Event = e, Revision = prior.Revision + (changed ? 1 : 0),
                LastUpdatedFrameTick = changed ? tick : prior.LastUpdatedFrameTick };
        }
    }
    internal IReadOnlyList<LogicalMomentumEvent> Snapshot() => _events.Values.OrderBy(e => e.Event.Tick)
        .ThenBy(e => e.SequenceIndex).ToArray();
}
