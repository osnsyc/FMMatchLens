using System.Threading.Channels;
using System.Diagnostics;
using FMMatchLens.Plugin.Diagnostics;
using FMMatchLens.Plugin.Domain;
using Microsoft.Data.Sqlite;
using static FMMatchLens.Plugin.Persistence.SqliteCommands;

namespace FMMatchLens.Plugin.Persistence.Indexing;

internal sealed record ArchiveEventSnapshot(long FileSize, long ModifiedTicks,
    IReadOnlyList<LogicalMomentumEvent> Events);

internal sealed class ArchiveIndexCoordinator : IDisposable
{
    private readonly SqliteConnectionFactory _connections;
    private SqliteConnection Open() => _connections.Open();
    private readonly Channel<IndexWork> _queue = Channel.CreateBounded<IndexWork>(new BoundedChannelOptions(1024)
        { SingleReader = true, FullMode = BoundedChannelFullMode.Wait });
    private readonly CancellationTokenSource _stop = new();
    private readonly Task _worker;
    private readonly Timer _timer;
    private int _queuedSnapshots;
    private sealed record IndexWork(string? Path, long ScanId = 0, ArchiveEventSnapshot? Events = null);
    private readonly object _scanGate = new();
    private long _revision;
    internal long Revision => Interlocked.Read(ref _revision);
    internal (bool Ready, bool Indexing, long Requested, long Completed, long Failed, bool Error) Progress
    {
        get { lock (_scanGate) return (_ready, _indexing, _requestedScanId, _completedScanId, _failedScanId, _lastError != null); }
    }
    private long _requestedScanId, _queuedScanId, _completedScanId, _failedScanId;
    private string? _scanError;
    private volatile bool _indexing = true;
    private volatile bool _ready;
    private string? _lastError;
    private readonly ArchiveIndexWriter _writer;
    private readonly ArchiveReconciler _reconciler;
    private readonly DatabaseDiagnostics _diagnostics;
    private readonly IncompleteArchiveCleanup _startupCleanup;
    private bool _startupCleanupComplete;
    private readonly DatabaseStartupProgress? _startupProgress;
    internal ArchiveIndexCoordinator(SqliteConnectionFactory connections, DatabaseDiagnostics diagnostics, DateTime startupTimeUtc, DatabaseStartupProgress? progress = null)
    {
        _startupProgress = progress;
        _diagnostics = diagnostics;
        _connections = connections;
        _writer = new ArchiveIndexWriter(connections.Options.ArchiveRoot);
        _reconciler = new ArchiveReconciler(connections.Options.ArchiveRoot, _writer);
        _startupCleanup = new IncompleteArchiveCleanup(connections.Options.ArchiveRoot, startupTimeUtc);
        _startupProgress?.Begin("indexing");
        using (var db = Open()) _ready = Convert.ToInt64(Scalar(db, "SELECT COUNT(*) FROM archives")) > 0;
        _worker = Task.Run(RunAsync);
        RequestScan();
        _timer = new Timer(_ => { try { RequestScan(); } catch (InvalidOperationException) { } }, null, connections.Options.ReconcileInterval, connections.Options.ReconcileInterval);
    }

    public object Status
    {
        get { lock (_scanGate) return new { enabled = true, indexing = _indexing, ready = _ready, lastError = _lastError,
            requestedScanId = _requestedScanId, completedScanId = _completedScanId, failedScanId = _failedScanId,
            scanError = _scanError, diagnostics = _diagnostics.Snapshot() }; }
    }
    internal StartupCheck StartupStatus
    {
        get
        {
            lock (_scanGate)
            {
                // Startup completes after a full scan and cleanup, even for an empty library.
                // Later periodic scans do not reset the startup result.
                if (_completedScanId > 0) return new(FMMatchLens.Plugin.Diagnostics.StartupStatus.Passed);
                if (_failedScanId > 0 && !_indexing) return new(FMMatchLens.Plugin.Diagnostics.StartupStatus.Failed, StartupReason.DatabaseFailed);
                return new(FMMatchLens.Plugin.Diagnostics.StartupStatus.Pending, StartupReason.DatabaseProcessing);
            }
        }
    }
    public long RequestScan()
    {
        lock (_scanGate)
        {
            if (_queuedScanId != 0) return _queuedScanId;
            var id = _requestedScanId + 1;
            if (!_queue.Writer.TryWrite(new IndexWork(null, id)))
                throw new InvalidOperationException("Archive index queue is full or closed; retry refresh.");
            _requestedScanId = _queuedScanId = id;
            _indexing = true;
            return id;
        }
    }
    public void Notify(string path, ArchiveEventSnapshot? events = null)
    {
        // A historical backfill may delay completion notifications. Bound retained
        // snapshots; paths are still queued and can recover events from the archive.
        if (events is not null && Interlocked.Increment(ref _queuedSnapshots) > 8)
        {
            Interlocked.Decrement(ref _queuedSnapshots);
            events = null;
        }
        // If saturated, the periodic reconciliation recovers every missed notification.
        if (!_queue.Writer.TryWrite(new IndexWork(path, Events: events)) && events is not null)
            Interlocked.Decrement(ref _queuedSnapshots);
    }

    private async Task RunAsync()
    {
        try
        {
            await foreach (var work in _queue.Reader.ReadAllAsync(_stop.Token))
            {
                if (work.Events is not null) Interlocked.Decrement(ref _queuedSnapshots);
                if (work.Path is null) { lock (_scanGate) _queuedScanId = 0; }
                try
                {
                    if (work.Path is null && !_startupCleanupComplete) _startupProgress?.Begin("indexing");
                    using var db = Open();
                    if (work.Path is null)
                    {
                        _indexing = true;
                        var started = Stopwatch.GetTimestamp();
                        var allocatedBefore = GC.GetAllocatedBytesForCurrentThread();
                        _reconciler.Reconcile(db, _stop.Token);
                        if (!_startupCleanupComplete)
                        {
                            _startupProgress?.Complete("indexing");
                            _startupProgress?.Begin("cleanup");
                            _startupCleanup.Run(db, _stop.Token);
                            _startupProgress?.Complete("cleanup");
                            _startupCleanupComplete = true;
                        }
                        _diagnostics.Reconciled(started, allocatedBefore);
                        Interlocked.Increment(ref _revision);
                        _ready = true;
                        lock (_scanGate) { _completedScanId = work.ScanId; _indexing = _queuedScanId != 0; }
                    }
                    else
                    {
                        _writer.Index(db, work.Path, work.Events);
                        Interlocked.Increment(ref _revision);
                    }
                    _lastError = null;
                }
                catch (OperationCanceledException) when (_stop.IsCancellationRequested) { throw; }
                catch (Exception ex)
                {
                    if (work.Path is null && !_startupCleanupComplete) _startupProgress?.Fail();
                    lock (_scanGate)
                    {
                        if (work.Path is null) { _failedScanId = work.ScanId; _scanError = ex.Message; }
                        _indexing = _queuedScanId != 0;
                        _lastError = ex.Message;
                    }
                    ArchiveDiagnostics.Warning($"Archive database update failed: {ex.Message}");
                }
            }
        }
        catch (OperationCanceledException) { }
    }

    public void Dispose()
    {
        _timer.Dispose();
        _queue.Writer.TryComplete();
        _stop.Cancel();
        _worker.GetAwaiter().GetResult();
        _stop.Dispose();
    }
}
