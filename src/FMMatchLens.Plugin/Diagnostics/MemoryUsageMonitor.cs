using System.Diagnostics;

namespace FMMatchLens.Plugin.Diagnostics;

// A managed runtime is shared by plugins. This measures that heap, not exclusive
// FMMatchLens ownership; process private/working-set figures are context only.
internal sealed class MemoryUsageMonitor : IDisposable
{
    private readonly Action<string> _log;
    private readonly MemoryThresholds _thresholds = new();
    private readonly Timer _timer;
    private int _polling, _disposed;

    internal MemoryUsageMonitor(Action<string> log)
    {
        _log = log;
        _timer = new Timer(_ => Poll(), null, TimeSpan.FromSeconds(10), TimeSpan.FromSeconds(10));
    }

    private void Poll()
    {
        if (Volatile.Read(ref _disposed) != 0 || Interlocked.Exchange(ref _polling, 1) != 0) return;
        try
        {
            var heap = GC.GetTotalMemory(forceFullCollection: false);
            var crossed = _thresholds.Observe(heap);
            if (crossed.Length == 0) return;
            var context = "";
            try
            {
                using var process = Process.GetCurrentProcess();
                context = FormattableString.Invariant($", processPrivateMiB={process.PrivateMemorySize64 / 1048576d:F1}, processWorkingSetMiB={process.WorkingSet64 / 1048576d:F1}");
            }
            catch { /* Heap reporting must work even without process counters. */ }
            if (Volatile.Read(ref _disposed) == 0)
                _log(FormattableString.Invariant($"FMMatchLens memory threshold: crossedMiB=[{string.Join(",", crossed)}], managedHeapMiB={heap / 1048576d:F1}, managedCommittedMiB={GC.GetGCMemoryInfo().TotalCommittedBytes / 1048576d:F1}{context}, scope=shared-managed-runtime (not plugin-exclusive); each threshold is reported once per load."));
        }
        catch { /* Optional monitoring must not escape the timer callback. */ }
        finally { Volatile.Write(ref _polling, 0); }
    }

    public void Dispose() { Volatile.Write(ref _disposed, 1); _timer.Dispose(); }
}

internal sealed class MemoryThresholds
{
    private static readonly int[] Levels = { 100, 250, 500, 1000 };
    private int _next;
    internal int[] Observe(long managedBytes)
    {
        var start = _next;
        while (_next < Levels.Length && managedBytes >= Levels[_next] * 1048576L) _next++;
        return start == _next ? Array.Empty<int>() : Levels[start.._next];
    }
}
