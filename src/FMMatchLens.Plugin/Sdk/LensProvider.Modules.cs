using FMMatchLens.Contracts;
using FMMatchLens.Plugin.Queries;

namespace FMMatchLens.Plugin.Sdk;

internal sealed partial class LensProvider : ISnapshotReader
{
    private readonly CancellationTokenSource _shutdown = new();
    private readonly SemaphoreSlim _readers = new(4, 4);
    private readonly SemaphoreSlim _requests = new(20, 20);

    private async Task<T> ReadAsync<T>(Func<CancellationToken, T> read, CancellationToken token)
    {
        token.ThrowIfCancellationRequested();
        if (_closed) throw new ObjectDisposedException(nameof(LensProvider));
        if (!_requests.Wait(0)) throw new LensReadException(ReadFailure.Busy);
        try
        {
            using var linked = CancellationTokenSource.CreateLinkedTokenSource(token, _shutdown.Token);
            var lifetime = linked.Token;
            await _readers.WaitAsync(lifetime).ConfigureAwait(false);
            try
            {
                var result = await Task.Run(() => read(lifetime), lifetime).ConfigureAwait(false);
                lifetime.ThrowIfCancellationRequested();
                if (_closed) throw new ObjectDisposedException(nameof(LensProvider));
                return result;
            }
            finally { _readers.Release(); }
        }
        finally { _requests.Release(); }
    }

    private FrozenSelection Validate(SnapshotRequest request)
    {
        ArgumentNullException.ThrowIfNull(request);
        if (request.Modules == 0 || (request.Modules & ~(MatchView.Modules & Capabilities)) != 0)
            throw new NotSupportedException("Invalid or disabled snapshot module.");
        return request.Selection == null ? FrozenSelection.All : new(request.Selection);
    }

    public Task<LensSnapshot> ReadSnapshotAsync(SnapshotRequest request, CancellationToken cancellationToken = default)
    {
        var players = Validate(request);
        var view = _queries.Current;
        return ReadAsync(_ => view.Project(request.Modules, players), cancellationToken);
    }

    public ILensSubscription SubscribeSnapshot(SnapshotRequest request, Action<LensSnapshot> callback,
        SnapshotSubscriptionOptions? options = null)
    {
        var players = Validate(request);
        options ??= new();
        return SubscribeState(callback, options, options.MaxRateHz, view => view.Project(request.Modules, players), deferInitial: true);
    }

    public ILensSubscription SubscribeEvents(Action<MatchEventNotification> callback, EventSubscriptionOptions? options = null)
    {
        if ((Capabilities & LensCapabilities.Events) == 0) throw new NotSupportedException("Events disabled.");
        options ??= new();
        var filter = new FrozenEventFilter(options.Filter);
        var delivery = new SubscriptionOptions { Thread = options.Thread, Capacity = options.Capacity };
        string? session = null;
        int next = 0;
        return Add(callback, delivery, (queue, view, initial) =>
        {
            var head = view.Head;
            if (session != head.Version.SessionId)
            {
                queue.NewSession();
                next = 0;
                session = head.Version.SessionId;
            }
            if (initial) next = head.Version.EventSequence;
            if (view.Status.Availability != LensAvailability.Ready || session == null) return;
            // Bound projection work per poll. Unread changes remain in the session index.
            var through = next + Math.Min(256, head.Version.EventSequence - next);
            while (next < through)
            {
                var change = head.Session!.Events[next++];
                if (view.Events.Project(session, change, filter) is { } item)
                    queue.Push(item, session, item.Sequence);
            }
        });
    }
}
