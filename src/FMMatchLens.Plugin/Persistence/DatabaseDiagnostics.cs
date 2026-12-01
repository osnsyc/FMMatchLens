using System.Diagnostics;
using FMMatchLens.Plugin.Diagnostics;

namespace FMMatchLens.Plugin.Persistence;

internal sealed class DatabaseDiagnostics
{
    private double _initializationMs;
    private long _initializationAllocatedBytes;
    private ReconciliationMeasurement? _initialScan;
    private ReconciliationMeasurement? _lastScan;

    internal void Initialized(long started, long allocatedBefore)
    {
        _initializationMs = (Stopwatch.GetTimestamp() - started) * 1000d / Stopwatch.Frequency;
        _initializationAllocatedBytes = GC.GetAllocatedBytesForCurrentThread() - allocatedBefore;
        ArchiveDiagnostics.Info(FormattableString.Invariant(
            $"SQLite database initialized: elapsedMs={_initializationMs:F2}, managedAllocatedBytes={_initializationAllocatedBytes}."));
    }

    internal void Reconciled(long started, long allocatedBefore)
    {
        var measurement = new ReconciliationMeasurement(
            (Stopwatch.GetTimestamp() - started) * 1000d / Stopwatch.Frequency,
            GC.GetAllocatedBytesForCurrentThread() - allocatedBefore);
        Volatile.Write(ref _lastScan, measurement);
        if (Interlocked.CompareExchange(ref _initialScan, measurement, null) is null)
            ArchiveDiagnostics.Info(FormattableString.Invariant(
                $"SQLite database initial reconciliation: elapsedMs={measurement.ElapsedMs:F2}, managedAllocatedBytes={measurement.ManagedAllocatedBytes}."));
    }

    internal object Snapshot() => new
    {
        initializationElapsedMs = _initializationMs,
        initializationManagedAllocatedBytes = _initializationAllocatedBytes,
        initialReconciliation = Volatile.Read(ref _initialScan),
        lastReconciliation = Volatile.Read(ref _lastScan),
        sqliteLibrary = SqliteNativeLibrary.MemoryUsage(),
        sharedManagedHeapBytes = GC.GetTotalMemory(forceFullCollection: false),
        memoryScope = "SQLite counters cover the shared native library; managed allocation is cumulative work, not retained memory; managed heap covers the shared runtime."
    };

    private sealed record ReconciliationMeasurement(double ElapsedMs, long ManagedAllocatedBytes);
}
