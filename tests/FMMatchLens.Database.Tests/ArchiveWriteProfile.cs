using System.Diagnostics;
using System.Text.Json;
using FMMatchLens.Plugin.Diagnostics;
using FMMatchLens.Plugin.Services;

internal static class ArchiveWriteProfile
{
    internal static void Run(string source)
    {
        if (!ArchiveReader.TryScan(source, 0, null, 1, int.MaxValue, true, out var scan) || scan.Frames.Count == 0)
            throw new InvalidDataException("Profile requires a readable archive with frames.");
        var directory = Directory.CreateTempSubdirectory("fmmatchlens-write-profile-").FullName;
        PluginLogger.Configure("debug");
        ArchiveDiagnostics.Configure(_ => { }, Console.WriteLine, _ => { });
        try
        {
            var output = Path.Combine(directory, "profile.fmlens");
            var allocations = GC.GetTotalAllocatedBytes(precise: true);
            var elapsed = Stopwatch.StartNew();
            double appendMs = 0, maxAppendMs = 0;
            var begin = Stopwatch.StartNew();
            using var writer = new ArchiveWriter(output, scan.Frames[0].MatchId, 0, ArchiveWriteOptions.Default);
            var beginMs = begin.Elapsed.TotalMilliseconds;
            if (scan.Metadata is not null) writer.WriteMetadata(scan.Metadata);
            foreach (var frame in scan.Frames)
            {
                var started = Stopwatch.GetTimestamp();
                writer.Append(frame);
                var ms = Stopwatch.GetElapsedTime(started).TotalMilliseconds;
                appendMs += ms;
                maxAppendMs = Math.Max(maxAppendMs, ms);
            }
            var complete = Stopwatch.StartNew();
            writer.Complete(1);
            var completeMs = complete.Elapsed.TotalMilliseconds;
            Console.WriteLine(JsonSerializer.Serialize(new
            {
                scope = "Accelerated replay of preloaded real frames outside the game. Excludes capture, native memory reads, frame creation and source decoding. Producer/worker overlap; allocation is process-wide cumulative work, not retained memory.",
                frames = scan.Frames.Count,
                outputBytes = new FileInfo(output).Length,
                elapsedMs = elapsed.Elapsed.TotalMilliseconds,
                beginMs, appendMs, maxAppendMs, completeMs,
                allocatedBytes = GC.GetTotalAllocatedBytes(precise: true) - allocations,
                performance = writer.GetPerformance(),
                failed = writer.HasFailed
            }));
        }
        finally
        {
            PluginLogger.Configure("release");
            Directory.Delete(directory, recursive: true);
        }
    }
}
