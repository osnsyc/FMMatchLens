using FMMatchLens.Plugin.Diagnostics;

namespace FMMatchLens.Plugin.Persistence;

/// <summary>Shared deferred lifetime, including capture stores created before initialization.</summary>
internal sealed class ArchiveDatabaseHost : IDisposable
{
    private readonly object _gate = new();
    private readonly string _root;
    private readonly DateTime _startupTimeUtc = DateTime.UtcNow;
    private Task? _initialization;
    private ArchiveDatabase? _database;
    private bool _disposed;
    private string? _error;
    private readonly DatabaseStartupProgress _progress = new();
    internal IReadOnlyDictionary<string, StartupCheck> StartupDetails => _progress.Snapshot;

    internal ArchiveDatabaseHost(string root) => _root = root;
    internal ArchiveDatabase? Database => Volatile.Read(ref _database);
    internal StartupCheck StartupStatus
    {
        get
        {
            lock (_gate)
            {
                if (_database is not null) return _database.StartupStatus;
                if (_error is not null) return new(FMMatchLens.Plugin.Diagnostics.StartupStatus.Failed, StartupReason.DatabaseFailed);
                return new(FMMatchLens.Plugin.Diagnostics.StartupStatus.Pending,
                    _initialization is null ? StartupReason.RequiresHook : StartupReason.DatabaseProcessing);
            }
        }
    }
    internal object Status
    {
        get
        {
            lock (_gate) return _database?.Status ?? (object)new
            {
                enabled = !_disposed && _error is null,
                initializing = !_disposed && _error is null,
                indexing = !_disposed && _error is null,
                ready = false,
                lastError = _error
            };
        }
    }

    internal void Start()
    {
        lock (_gate)
        {
            if (_disposed || _initialization is not null) return;
            _initialization = Task.Run(() =>
            {
                try
                {
                    var database = new ArchiveDatabase(_root, _startupTimeUtc, _progress);
                    lock (_gate)
                    {
                        if (!_disposed) { Volatile.Write(ref _database, database); return; }
                    }
                    database.Dispose();
                }
                catch (Exception ex)
                {
                    _progress.Fail();
                    lock (_gate) _error = ex.Message;
                    ArchiveDiagnostics.Warning($"SQLite database unavailable; using legacy archives: {ex.Message}");
                }
            });
        }
    }

    public void Dispose()
    {
        Task? initialization;
        lock (_gate) { _disposed = true; initialization = _initialization; }
        initialization?.GetAwaiter().GetResult();
        Interlocked.Exchange(ref _database, null)?.Dispose();
    }
}
