using FMMatchLens.Contracts;
using FMMatchLens.Plugin.Queries;

namespace FMMatchLens.Plugin.Sdk;

internal sealed partial class LensProvider : IHistoryReader, IEventReader
{
    public ReadView OpenReadView() => _queries.OpenView();

    public Task<LensSnapshot> ReadSnapshotAtAsync(ReadView view, SnapshotRequest request,
        CancellationToken cancellationToken = default)
    {
        var players = Validate(request);
        return AtAsync(view, (lease, _) => lease.View.Project(request.Modules, players), cancellationToken);
    }

    public Task<ReadPage<FrameRecord>> ReadFramesAsync(ReadView view, FrameQuery query,
        PageCursor? cursor = null, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(query);
        if ((Capabilities & LensCapabilities.History) == 0 || query.Modules == 0 ||
            (query.Modules & ~(MatchView.Modules & ~LensCapabilities.Metadata & Capabilities)) != 0)
            throw new NotSupportedException("Invalid or disabled history module. Read metadata using ReadSnapshotAtAsync.");
        var players = query.Selection == null ? FrozenSelection.All : new FrozenSelection(query.Selection);
        return AtAsync(view, (lease, token) => HistoryQueryService.Read(lease, query, players, cursor, token), cancellationToken);
    }

    public Task<ReadPage<MatchEventNotification>> ReadEventsAsync(ReadView view, EventQuery query,
        PageCursor? cursor = null, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(query);
        if ((Capabilities & LensCapabilities.EventReplay) == 0) throw new NotSupportedException("Event replay disabled.");
        var filter = new FrozenEventFilter(query.Filter);
        return AtAsync(view, (lease, token) => EventQueryService.Read(lease, query, filter, cursor, token), cancellationToken);
    }

    private Task<T> AtAsync<T>(ReadView token, Func<ReadLease, CancellationToken, T> read, CancellationToken cancellationToken) =>
        ReadAsync(lifetime =>
        {
            var result = read(_queries.Resolve(token), lifetime);
            // A switch during projection invalidates even an otherwise coherent old page.
            _queries.Resolve(token);
            return result;
        }, cancellationToken);
}
