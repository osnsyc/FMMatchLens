using System.Diagnostics;
using FMMatchLens.Contracts;
using FMMatchLens.Plugin.Queries;

namespace FMMatchLens.Plugin.Sdk;

internal interface IDispatch : ILensSubscription
{
    void Prepare(MatchView view, bool initial);
    void DispatchUnity();
    void Stop(string reason);
}

internal static class CallbackDispatch
{
    [ThreadStatic] internal static int Depth;
}

internal sealed class Subscription<T> : IDispatch where T : class
{
    private readonly record struct Item(T Value, string? Session, long Sequence);
    private readonly Queue<Item> _pending = new();
    private readonly SubscriptionOptions _options;
    private readonly bool _latestOnly;
    private readonly long _interval;
    private Action<Subscription<T>, MatchView, bool>? _prepare;
    private Action<IDispatch>? _remove;
    private Action<T>? _callback;
    private int _scheduled, _slow, _failures, _dispatchThread;
    private long _due, _dropped, _coalesced, _errors, _last;
    private string? _session, _disabled;
    private bool _resync;

    public Subscription(Action<T> callback, SubscriptionOptions options, Action<IDispatch> remove,
        Action<Subscription<T>, MatchView, bool> prepare, double? maxRateHz)
    {
        ArgumentNullException.ThrowIfNull(callback);
        if (options.Capacity is < 1 or > 1024 || !Enum.IsDefined(options.Thread))
            throw new ArgumentOutOfRangeException(nameof(options));
        if (maxRateHz is double rate)
        {
            if (!double.IsFinite(rate) || rate is < 0.1 or > 120) throw new ArgumentOutOfRangeException(nameof(maxRateHz));
            _interval = (long)(Stopwatch.Frequency / rate);
            _latestOnly = true;
        }
        _callback = callback;
        _options = options;
        _prepare = prepare;
        _remove = remove;
    }

    public void Prepare(MatchView view, bool initial)
    {
        // Serialized by the provider. This delegate is a host projection only.
        Volatile.Read(ref _prepare)?.Invoke(this, view, initial);
        if (_options.Thread == CallbackThread.Background && Ready() && Interlocked.Exchange(ref _scheduled, 1) == 0)
            ThreadPool.QueueUserWorkItem(static s => s.DispatchBackground(), this, preferLocal: false);
    }

    public bool RateLimited
    {
        get { lock (_pending) return Stopwatch.GetTimestamp() < _due; }
    }

    public void NewSession()
    {
        lock (_pending)
        {
            _dropped += _pending.Count;
            _pending.Clear();
            _due = 0;
            _resync = false;
        }
    }

    public void Push(T value, string? session, long sequence, bool urgent = false)
    {
        lock (_pending)
        {
            if (_disabled != null) return;
            if (_latestOnly && _pending.Count > 0)
            {
                _pending.Clear();
                _coalesced++;
            }
            if (_pending.Count == _options.Capacity)
            {
                _pending.Dequeue();
                _dropped++;
                _resync = true;
            }
            if (urgent) _due = 0;
            _pending.Enqueue(new(value, session, sequence));
        }
    }

    public void Gap(long missing)
    {
        lock (_pending) { _dropped += missing; _resync = true; }
    }

    private bool Ready()
    {
        lock (_pending) return _pending.Count != 0 && Stopwatch.GetTimestamp() >= _due;
    }

    private void DispatchBackground()
    {
        try
        {
            for (int i = 0; i < 32 && Ready(); ++i) Dispatch();
        }
        finally { Volatile.Write(ref _scheduled, 0); }
    }

    public void DispatchUnity()
    {
        if (_options.Thread == CallbackThread.UnityUpdate) Dispatch();
    }

    private void Dispatch()
    {
        Item item;
        Action<T> callback;
        lock (_pending)
        {
            if (_callback is null || _dispatchThread != 0 || _pending.Count == 0 || Stopwatch.GetTimestamp() < _due) return;
            item = _pending.Dequeue();
            callback = _callback;
            _last = item.Sequence;
            _session = item.Session;
            _due = Stopwatch.GetTimestamp() + _interval;
            // Claim the callback before releasing the queue lock. Stop waits for
            // this dispatch, including the gap before entering consumer code.
            _dispatchThread = Environment.CurrentManagedThreadId;
        }

        // Never call a mod while holding the queue, publisher or capture lock.
        var start = Stopwatch.GetTimestamp();
        CallbackDispatch.Depth++;
        try
        {
            try { callback(item.Value); _failures = 0; }
            catch
            {
                lock (_pending) _errors++;
                if (++_failures >= 3) Stop("callback_errors");
            }
            if (_options.Thread == CallbackThread.UnityUpdate)
            {
                _slow = Stopwatch.GetTimestamp() - start > Stopwatch.Frequency / 500 ? _slow + 1 : 0;
                if (_slow >= 3) Stop("slow_callback");
            }
        }
        finally
        {
            CallbackDispatch.Depth--;
            lock (_pending)
            {
                _dispatchThread = 0;
                Monitor.PulseAll(_pending);
            }
        }
    }

    public SubscriptionDiagnostics GetDiagnostics()
    {
        lock (_pending) return new(_pending.Count, _dropped, _coalesced, _errors, _last, _session, _resync, _disabled);
    }

    public void Dispose() => Stop("disposed");

    public void Stop(string reason)
    {
        lock (_pending)
        {
            _disabled ??= reason;
            _pending.Clear();
            _callback = null;
            Volatile.Write(ref _prepare, null);
            // Callback-initiated cancellation lets existing dispatches unwind,
            // avoiding self-waits and cycles between two disposing callbacks.
            // Callers outside SDK callbacks wait until the claimed dispatch ends.
            while (_dispatchThread != 0 && CallbackDispatch.Depth == 0)
                Monitor.Wait(_pending);
        }
        Interlocked.Exchange(ref _remove, null)?.Invoke(this);
    }
}
