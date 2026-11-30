namespace FMMatchLens.Plugin.Diagnostics;

// Worker time overlaps the producer's hook time. QueueWaitMs measures TryAdd
// elapsed time (including its small immediate-enqueue cost), not CPU time.
internal sealed record ArchivePerformanceSnapshot(double QueueWaitMs, double EncodeMs,
    double CompressionMs, double WriteMs, long Chunks, int MaxQueueDepth);
