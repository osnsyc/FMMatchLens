using System.Diagnostics;
using System.Text.Json;
using FMMatchLens.Plugin.Diagnostics;

namespace FMMatchLens.Plugin.Memory;

internal sealed partial class GameMatchTickHook
{
    private static object Mode1MatchCoverageReport(Mode1MatchState state)
    {
        var c = state.Coverage; var scale = 1000d / Stopwatch.Frequency;
        return new { c.FirstTick, c.LastTick, c.Frames, c.MissingTicks, c.DuplicateObservations, c.FinalRefreshes,
            c.GapCount,
            c.NonAdvancingCalls, c.MultiTickCalls, c.Rewinds, c.NestedCalls, c.ReadFailures, c.CaptureFailures, c.EntryObservations,
            c.Finished, StageCalls = c.StageCalls.ToArray(), StageNativeMs = c.StageNativeTicks.Select(t => t * scale).ToArray(),
            StageManagedMs = c.StageManagedTicks.Select(t => t * scale).ToArray(),
            ReturnStageCounts = c.ReturnStageCounts.Select((count, stage) => new { stage, count }).Where(v => v.count > 0).ToArray(),
            InnerManagedMsBeforeFinalize = state.InnerManagedTicks * scale };
    }

    private void PublishMode1MatchProgress(Mode1MatchState state, bool force)
    {
        if (state.Closed || !PluginLogger.IsDebugEnabled) return;
        var now = Stopwatch.GetTimestamp();
        if (!force && now < state.NextProgressAt) return;
        state.NextProgressAt = now + Stopwatch.Frequency;
        Volatile.Write(ref state.Progress, $"generation={state.Generation}, tick={state.Coverage.LastTick}, frames={state.Coverage.Frames}, missingTicks={state.Coverage.MissingTicks}");
    }
    private void ReportMode1MatchProgress()
    {
        var now = Stopwatch.GetTimestamp();
        if (now - _mode1MatchLastReport < Stopwatch.Frequency * 5) return;
        _mode1MatchLastReport = now;
        if (!_matchStageHooksEnabled || !_captureOptions.CaptureDetailedMatches) return;
        var inventory = $"instances={_mode1MatchInstances.Count}, writers={Volatile.Read(ref _mode1MatchWriters)}, peakWriters={Volatile.Read(ref _mode1MatchPeakWriters)}, capacityDrops={Interlocked.Read(ref _mode1MatchCapacityDrops)}, concurrentOrNestedSkips={Interlocked.Read(ref _mode1MatchConcurrentSkips)}";
        var changed = inventory != _mode1MatchLastInventory;
        if (PluginLogger.IsDebugEnabled)
        {
            if (changed)
                QueueDiagnostic(DiagnosticSeverity.Debug, $"GAME_MATCH mode1 hook inventory: {inventory}.");
            foreach (var state in _mode1MatchInstances.Values)
                if (!state.Closed && Volatile.Read(ref state.Progress) is { } progress && !ReferenceEquals(progress, state.LastReportedProgress))
                { state.LastReportedProgress = progress; QueueDiagnostic(DiagnosticSeverity.Debug, $"GAME_MATCH mode1 progress: {progress}."); }
        }
        if (changed) _mode1MatchLastInventory = inventory;
        if (changed && (_mode1MatchCapacityDrops > 0 || _mode1MatchConcurrentSkips > 0))
            QueueDiagnostic(DiagnosticSeverity.Warning, $"GAME_MATCH mode1 capacity/concurrency: capacityDrops={_mode1MatchCapacityDrops}, concurrentOrNestedSkips={_mode1MatchConcurrentSkips}, writers={_mode1MatchWriters}.");
    }
    private Action<string> CaptureMode1MatchStatus(Mode1MatchState state, CaptureSession session, string reason, bool complete)
    {
        var snapshot = JsonSerializer.SerializeToNode(new
        {
            SchemaVersion = 2, Kind = "mode1_capture", Mode = 1, Complete = complete, Reason = reason,
            Build = _mode1MatchBuildName, BuildSha256 = _mode1MatchBuildSha256, StageRvas = _mode1MatchStageRvas,
            StageResolution = _mode1MatchStageResolution, StageResolutionMethod = GameMatchStageResolution.Method, CaptureOptions = _captureOptions,
            state.Generation, state.Identity, state.StartedAtUtc, state.LastReturnedAtUtc, state.InitialEntryTick,
            ElapsedMs = (state.LastReturnedAtUtc - state.StartedAtUtc).TotalMilliseconds,
            state.OuterCalls, state.LastTargetTick, state.LastSource, state.Conflicts,
            state.MetadataFailures,
            OuterOriginalWallMs = state.OuterOriginalWallTicks * 1000d / Stopwatch.Frequency,
            Sampling = new { MotionIntervalTicks = 1, NonMotionIntervalTicks = 40, FullPrecisionThroughTick = PreLockCaptureMaxTick,
                state.Sampler.Frames, state.Sampler.SlowSamples, FinalOuterSnapshotForced = state.Coverage.FinalRefreshes > 0 },
            Coverage = Mode1MatchCoverageReport(state),
            CapturePerformance = state.Performance!.Snapshot(),
            TimelinePerformance = session.Timeline.AppendPerformance,
            MotionEvidence = state.Motion,
            Note = "Observed post-stage states; outer-loop listener work follows stage return. Stage5 is inline and unhooked. Gaps are not backfilled. Adjusted native time excludes measured inner managed work, not all callback transition costs."
        })!;
        return path =>
        {
            snapshot["ArchivePerformance"] = JsonSerializer.SerializeToNode(session.Timeline.CompletedArchivePerformance);
            File.WriteAllText(path + ".capture.json", snapshot.ToJsonString());
        };
    }
}
