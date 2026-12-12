using System.Diagnostics;
using System.Diagnostics.CodeAnalysis;
using FMMatchLens.Contracts;
using FMMatchLens.Plugin.Queries;

namespace FMMatchLens.Plugin.Sdk;

internal sealed partial class LensProvider : ILensMatchDataProvider, IDisposable
{
    private readonly object _gate = new();
    private readonly MatchQueryService _queries;
    private readonly bool _ownsQueries;
    private readonly Timer? _timer;
    private volatile IDispatch[] _subscriptions = Array.Empty<IDispatch>();
    private IDispatch[] _stopping = Array.Empty<IDispatch>();
    private IDisposable? _registration;
    private volatile bool _closed;
    private int _cursor, _pumping, _preparing;

    public LensProvider(LiveReadStore source, bool automatic = true, LensCapabilities disabled = LensCapabilities.None,
        Func<long>? clock = null, MatchQueryService? queries = null, ArchiveCatalog? catalog = null)
    {
        Capabilities = LensCapabilities.Summary | LensCapabilities.Motion |
            ((MatchView.Modules | LensCapabilities.Events | LensCapabilities.History | LensCapabilities.EventReplay) & ~disabled);
        if (catalog != null && !disabled.HasFlag(LensCapabilities.Archives))
        {
            _catalog = catalog;
            Capabilities |= LensCapabilities.Archives;
        }
        _ownsQueries = queries == null;
        _queries = queries ?? new(source, LensAvailability.Pending, clock);
        if (automatic) _timer = new Timer(_ => Prepare(), null, 16, 16);
    }

    public void Register()
    {
        lock (_gate)
        {
            if (_closed) throw new ObjectDisposedException(nameof(LensProvider));
            _registration = LensApi.RegisterProvider(this);
        }
    }

    public int ApiMajorVersion => LensApi.MajorVersion;
    public int ApiMinorVersion => LensApi.MinorVersion;
    public LensCapabilities Capabilities { get; }
    public LensStatus Status => _queries.Current.Status;
    public void SetAvailability(LensAvailability value) => _queries.SetAvailability(value);

    public bool TryGetLatestSummary([NotNullWhen(true)] out SummarySnapshot? snapshot) =>
        (snapshot = _queries.Current.Summary) != null;
    public bool TryGetLatestMotion([NotNullWhen(true)] out MotionSnapshot? snapshot) =>
        (snapshot = _queries.Current.Motion) != null;

    public ILensSubscription SubscribeSummary(Action<SummarySnapshot> callback, SummarySubscriptionOptions? options = null) =>
        SubscribeState(callback, options ?? new(), options?.MaxRateHz ?? 4, view => view.Summary);

    private ILensSubscription SubscribeState<T>(Action<T> callback, SubscriptionOptions options, double rate,
        Func<MatchView, T?> project, bool deferInitial = false) where T : class
    {
        string? session = null;
        long revision = -1;
        return Add(callback, options, (queue, view, initial) =>
        {
            var status = view.Status;
            if (session != status.SessionId)
            {
                session = status.SessionId;
                revision = -1;
                queue.NewSession();
            }
            if (status.Availability != LensAvailability.Ready || status.Revision == revision) return;
            // Cold modules are prepared on the worker, including an initial
            // observation. Superseded display updates need no projection.
            if (initial && deferInitial && options.EmitInitial) return;
            if (!initial && status.State == LensState.Live && queue.RateLimited) return;
            revision = status.Revision;
            if ((!initial || options.EmitInitial) && project(view) is { } value)
                queue.Push(value, session, revision, status.State != LensState.Live);
        }, rate);
    }

    public ILensSubscription SubscribeLifecycle(Action<LensStatus> callback, SubscriptionOptions? options = null)
    {
        options ??= new();
        long after = 0;
        var availability = LensAvailability.Pending;
        return Add(callback, options, (queue, view, initial) =>
        {
            var through = view.Head.Version.LifecycleSequence;
            if (initial || availability != view.Status.Availability)
            {
                if (!initial || options.EmitInitial) queue.Push(view.Status, view.Status.SessionId, through);
            }
            else if (through != after)
            {
                var changes = _queries.Transitions(after, through);
                if (changes.Length < through - after) queue.Gap(through - after - changes.Length);
                foreach (var v in changes) queue.Push(MatchView.ToStatus(v, availability), v.SessionId, v.LifecycleSequence);
            }
            after = through;
            availability = view.Status.Availability;
        });
    }

    private ILensSubscription Add<T>(Action<T> callback, SubscriptionOptions options,
        Action<Subscription<T>, MatchView, bool> prepare, double? rate = null) where T : class
    {
        lock (_gate)
        {
            if (_closed) throw new ObjectDisposedException(nameof(LensProvider));
            if (_subscriptions.Length >= 256) throw new InvalidOperationException("Subscription limit reached.");
            var item = new Subscription<T>(callback, options, Remove, prepare, rate);
            item.Prepare(_queries.Current, true);
            _subscriptions = _subscriptions.Append(item).ToArray();
            return item;
        }
    }

    private void Remove(IDispatch item)
    {
        lock (_gate) _subscriptions = _subscriptions.Where(s => s != item).ToArray();
    }

    internal void Prepare()
    {
        if (Interlocked.Exchange(ref _preparing, 1) != 0) return;
        try
        {
            List<IDispatch>? failed = null;
            lock (_gate)
            {
                if (_closed) return;
                var view = _queries.Current;
                _queries.Prune();
                foreach (var item in _subscriptions)
                {
                    try { item.Prepare(view, false); }
                    catch { (failed ??= new()).Add(item); }
                }
            }
            // Stopping can wait for consumer code that reenters the provider.
            if (failed is not null)
                foreach (var item in failed) item.Stop("projection_failed");
        }
        finally { Volatile.Write(ref _preparing, 0); }
    }

    internal void Pump()
    {
        if (Interlocked.Exchange(ref _pumping, 1) != 0) return;
        try
        {
            var items = _subscriptions;
            var deadline = Stopwatch.GetTimestamp() + Stopwatch.Frequency / 500;
            for (int i = 0; i < Math.Min(128, items.Length) && Stopwatch.GetTimestamp() < deadline; ++i)
            {
                if (_cursor >= items.Length) _cursor = 0;
                items[_cursor++].DispatchUnity();
            }
        }
        finally { Volatile.Write(ref _pumping, 0); }
    }

    public void Dispose()
    {
        IDispatch[] items;
        lock (_gate)
        {
            if (!_closed)
            {
                _closed = true;
                _registration?.Dispose();
                _registration = null;
                _timer?.Dispose();
                _shutdown.Cancel();
                _shutdown.Dispose();
                _stopping = _subscriptions;
                _subscriptions = Array.Empty<IDispatch>();
                if (_ownsQueries) _queries.Close();
            }
            items = _stopping;
        }
        // Concurrent disposers also drain the same subscriptions. Never wait
        // while holding the provider lock: callbacks may enter SDK methods.
        foreach (var item in items) item.Stop("provider_unloaded");
    }
}
