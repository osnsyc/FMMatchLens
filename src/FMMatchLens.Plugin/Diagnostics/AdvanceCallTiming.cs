using System.Diagnostics;

namespace FMMatchLens.Plugin.Diagnostics;

// Measures only native advance; excludes managed capture, archive I/O and gate waits.
internal readonly record struct AdvanceCallTiming(long StartedTimestamp, long ReturnedTimestamp, DateTimeOffset StartedAtUtc)
{
    public long InnerManagedTicks { get; init; }
    public long NativeTicks => Math.Max(0, ReturnedTimestamp - StartedTimestamp - InnerManagedTicks);
    public DateTimeOffset ReturnedAtUtc => StartedAtUtc.AddSeconds(Math.Max(0, ReturnedTimestamp - StartedTimestamp) / (double)Stopwatch.Frequency);
}
