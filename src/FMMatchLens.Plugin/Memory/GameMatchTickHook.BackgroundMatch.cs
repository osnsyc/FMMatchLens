using System.Collections.Concurrent;
using System.Diagnostics;
using System.Text.Json;
using FMMatchLens.Plugin.Diagnostics;
using FMMatchLens.Plugin.Domain;
using FMMatchLens.Plugin.Services;

namespace FMMatchLens.Plugin.Memory;

internal sealed partial class GameMatchTickHook
{
    private const int MaxMode0Instances = 512;
    private readonly ConcurrentDictionary<nint, Mode0State> _mode0Instances = new();
    private readonly object _mode0CreationGate = new();
    private int _mode0WriterCount;
    private long _mode0CapacityDrops;
    private long _reportedMode0CapacityDrops;

    private Mode0State? GetMode0State(nint match, bool create)
    {
        if (_mode0Instances.TryGetValue(match, out var current)) return current;
        if (!create) return null;
        lock (_mode0CreationGate)
        {
            if (_mode0Instances.TryGetValue(match, out current)) return current;
            if (_mode0Instances.Count >= MaxMode0Instances)
            {
                Interlocked.Increment(ref _mode0CapacityDrops);
                return null;
            }
            current = new Mode0State();
            _mode0Instances[match] = current;
            return current;
        }
    }

    // Called under the per-address gate, immediately after native advance.
    // Background frames go straight to their own streaming writer, never the
    // dashboard frame pool, shared pre-lock cache, or live timeline.
    private RawRealtimeTickFrame? CaptureMode0BackgroundMatch(in GameMatchTickRecord record,
        in TeamTickSnapshot home, in TeamTickSnapshot away, bool preserveLivePrecision)
    {
        if (!_mode0Instances.TryGetValue(record.MatchAddress, out var state) || record.InstanceGeneration == 0) return null;
        if (!MatchCaptureRules.AllowsBackgroundMatch(_captureOptions, record.Identity))
        {
            if (state.Session is not null) CloseMode0Stream(state, false, "capture_mode_excluded");
            return null;
        }
        try
        {
            if (state.Generation != record.InstanceGeneration)
            {
                CloseMode0Stream(state, false, "identity_changed");
                state.Policy = new Mode0CapturePolicy();
                state.Closed = false;
                state.MetadataAt = 0;
                state.Sampler = new BackgroundMatchFrameSampler();
                state.Identity = record.Identity;
                Volatile.Write(ref state.Generation, record.InstanceGeneration);
            }
            state.LastSeen = record.CapturedTimestamp;
            if (state.Closed) return null;
            state.Identity = record.Identity ?? state.Identity;
            if (record.IsTerminal)
            {
                CloseMode0Stream(state, false, "teams_cleared_without_final_frame");
                return null;
            }
            if (record.Tick < 0) return null;
            state.Policy.Observe((uint)record.Param2, record.Tick, record.FinishedByFlags, record.CapturedTimestamp);
            if (_activeSession is { } live &&
                (live.Animated == record.MatchAddress && live.Generation == record.InstanceGeneration ||
                 live.Simulation == record.MatchAddress && live.SimulationGeneration == record.InstanceGeneration))
                state.Policy.MarkLive();
            if (state.Policy.IsLive || state.Policy.MixedModes || state.Policy.FirstTick > 1 || record.Identity is not { HasTeams: true })
            {
                CloseMode0Stream(state, false, state.Policy.IsLive ? "live_related" : "ineligible_start_or_mode");
                return null;
            }
            if (state.Session is null)
            {
                Interlocked.Increment(ref _mode0WriterCount);
                state.OwnsWriterSlot = true;
                var timeline = _timeline.CreateBackgroundMatchTimeline();
                state.Session = new CaptureSession(record.MatchAddress, 0, record.InstanceGeneration, 0,
                    record.Identity, timeline, GetTacticalSampler(record.MatchAddress, record.InstanceGeneration));
                state.Frame = new RawRealtimeTickFrame(-1);
                timeline.Begin(record.MatchAddress);
                var timing = PluginLogger.IsDebugEnabled ? GetAdvanceTiming(record.MatchAddress, record.InstanceGeneration) : null;
                QueueDiagnostic(DiagnosticSeverity.Info,
                    $"GAME_MATCH mode0 pending: match={FormatPointer(record.MatchAddress)}, generation={record.InstanceGeneration}, " +
                    (timing is null ? "" : $"startedAtUtc={timing.StartedAtUtc:O}, ") +
                    $"homeType={record.Identity.HomeTeamType}/{Mode0CapturePolicy.TeamTypeLabel(record.Identity.HomeTeamType)}, " +
                    $"awayType={record.Identity.AwayTeamType}/{Mode0CapturePolicy.TeamTypeLabel(record.Identity.AwayTeamType)}, " +
                    $"human={HumanOrUnknown(record.Identity)}, nonMotionIntervalTicks={BackgroundMatchFrameSampler.IntervalTicks}, " +
                    $"fullPrecisionPreLockThroughTick={PreLockCaptureMaxTick}.");
            }
            var session = state.Session;
            var sampleSlow = state.Sampler.ShouldSample(record.Tick, preserveLivePrecision, record.FinishedByFlags);
            if (sampleSlow && (record.CapturedTimestamp >= state.MetadataAt || record.FinishedByFlags))
            {
                state.MetadataAt = record.CapturedTimestamp + Stopwatch.Frequency;
                var metadataStarted = PerformanceTimestamp;
                try { CaptureMetadataPayload(session, record, ReadMatchDate(record.MatchAddress))?.Invoke(); }
                catch (Exception ex)
                {
                    QueueDiagnostic(DiagnosticSeverity.Warning, $"GAME_MATCH mode0 metadata unavailable: generation={record.InstanceGeneration}, {ex.Message}");
                }
                finally { _hookPerformance.MetadataTicks += PerformanceTimestamp - metadataStarted; }
            }
            if (!TryCaptureRealtimeFrame(record, home, away, session, state.Frame, state.Sampler, sampleSlow))
            {
                CloseMode0Stream(state, false, "frame_rejected");
                return null;
            }
            var snapshot = state.Frame;
            if (record.FinishedByFlags)
            {
                var reason = state.Policy.CompletionReason(HumanOrUnknown(state.Identity), Stopwatch.Frequency);
                CloseMode0Stream(state, reason == "background", reason);
            }
            return snapshot;
        }
        catch (Exception ex)
        {
            QueueDiagnostic(DiagnosticSeverity.Warning, $"GAME_MATCH mode0 capture failed: match={FormatPointer(record.MatchAddress)}, {ex.Message}");
            CloseMode0Stream(state, false, "capture_failure");
            return null;
        }
    }

    private bool PublishMode0LiveCopy(RawRealtimeTickFrame snapshot)
    {
        if (!_realtimeFrames.TryRent(out var copy)) return false;
        try { snapshot.CopyTo(copy); _realtimeFrames.Publish(copy); return true; }
        catch { _realtimeFrames.ReleaseUnpublished(copy); throw; }
    }

    private static bool HumanOrUnknown(MatchInstanceIdentity? identity) =>
        identity?.HomeIsHuman != false || identity.AwayIsHuman != false;

    private void MarkMode0Live(nint address)
    {
        if (_mode0Instances.TryGetValue(address, out var state) &&
            _candidates.TryGetValue(address, out var candidate) && Volatile.Read(ref state.Generation) == candidate.Generation)
            state.Policy.MarkLive();
    }

    private void CloseMode0Stream(Mode0State state, bool completed, string reason)
    {
        state.Closed = true;
        var session = state.Session;
        state.Session = null;
        state.Frame = null;
        try
        {
            if (session is null) return;
            if (completed)
            {
                session.Timeline.MarkEnded(session.Animated);
                var path = session.Timeline.CompletedArchivePath;
                if (path is not null)
                {
                    if (PluginLogger.IsDebugEnabled)
                    {
                        File.WriteAllText(path + ".capture.json", JsonSerializer.Serialize(new
                        {
                            SchemaVersion = 2, Kind = "mode0_capture", Mode = 0, Complete = true,
                            CaptureOptions = _captureOptions,
                            Sampling = new { NonMotionIntervalTicks = BackgroundMatchFrameSampler.IntervalTicks,
                                FullPrecisionPreLockThroughTick = PreLockCaptureMaxTick,
                                state.Sampler.Frames, state.Sampler.SlowSamples, FinalSnapshotForced = true },
                            MatchId = session.Timeline.GetStatus().MatchId,
                            session.Generation, Identity = state.Identity,
                            Timing = GetAdvanceTiming(session.Animated, session.Generation),
                            ArchivePerformance = session.Timeline.CompletedArchivePerformance,
                            TimelinePerformance = session.Timeline.AppendPerformance,
                            ArchiveCompletedAtUtc = DateTimeOffset.UtcNow,
                            state.Policy.FirstTick, state.Policy.LastTick, state.Policy.HasGaps,
                            TeamTypeLabelsAreHeuristic = true,
                            HomeTeamType = Mode0CapturePolicy.TeamTypeLabel(state.Identity?.HomeTeamType),
                            AwayTeamType = Mode0CapturePolicy.TeamTypeLabel(state.Identity?.AwayTeamType)
                        }));
                        RegisterCaptureSidecar(session.Animated, session.Generation, path);
                    }
                    QueueDiagnostic(DiagnosticSeverity.Info, $"GAME_MATCH mode0 background archived: generation={session.Generation}, path={path}.");
                }
                session.Timeline.CloseBackgroundMatch();
            }
            else session.Timeline.DiscardBackgroundMatch();
            if (reason is "tick_gaps" or "frame_rejected" or "capture_failure")
                QueueDiagnostic(DiagnosticSeverity.Warning, $"GAME_MATCH mode0 archive rejected: match={FormatPointer(session.Animated)}, generation={session.Generation}, reason={reason}.");
            QueueDiagnostic(DiagnosticSeverity.Debug, $"GAME_MATCH mode0 closed: match={FormatPointer(session.Animated)}, generation={session.Generation}, reason={reason}.");
        }
        catch (Exception ex)
        {
            QueueDiagnostic(DiagnosticSeverity.Warning, $"GAME_MATCH mode0 close failed: reason={reason}, {ex.Message}");
            if (session?.Timeline.CompletedArchivePath is null) session?.Timeline.DiscardBackgroundMatch();
            else session.Timeline.CloseBackgroundMatch();
        }
        finally
        {
            session?.Momentum.Dispose();
            if (state.OwnsWriterSlot) { state.OwnsWriterSlot = false; Interlocked.Decrement(ref _mode0WriterCount); }
        }
    }

    private void MaintainMode0Archives(long now)
    {
        var drops = Interlocked.Read(ref _mode0CapacityDrops);
        if (drops != _reportedMode0CapacityDrops)
        {
            _reportedMode0CapacityDrops = drops;
            QueueDiagnostic(DiagnosticSeverity.Warning, $"GAME_MATCH mode0 capacity drops: total={drops}, instances={_mode0Instances.Count}, writers={Volatile.Read(ref _mode0WriterCount)}.");
        }
        foreach (var pair in _mode0Instances)
        {
            var state = pair.Value;
            if (!Monitor.TryEnter(state.Gate)) continue;
            try
            {
                if (state.Session is not null && state.Policy.IsLive) CloseMode0Stream(state, false, "live_pair");
                else if (!state.Closed && state.Policy.IsHumanWarmup(HumanOrUnknown(state.Identity), now, Stopwatch.Frequency))
                {
                    CloseMode0Stream(state, false, "human_720_warmup");
                }
                // Preserve the original live start buffer until another animated
                // instance has actually been selected for this session.
                if (state.Policy.IsHumanWarmup(HumanOrUnknown(state.Identity), now, Stopwatch.Frequency) &&
                    _activeSession is { } live && live.Animated != pair.Key)
                    ReleasePreLockFrameCache(pair.Key, state.Generation);
                // Keep the per-address gate stable during long pauses. Identity
                // generation, never a silence timeout, determines address reuse.
            }
            finally { Monitor.Exit(state.Gate); }
        }
    }

    private void StopMode0Archives()
    {
        foreach (var state in _mode0Instances.Values)
            lock (state.Gate) CloseMode0Stream(state, false, "plugin_stop");
        _mode0Instances.Clear();
    }

    private sealed class Mode0State
    {
        public readonly object Gate = new();
        public long Generation, LastSeen, MetadataAt;
        public Mode0CapturePolicy Policy = new();
        public BackgroundMatchFrameSampler Sampler = new();
        public TeamTickSnapshot HomeValues, AwayValues;
        public nint SnapshotHomeTeam, SnapshotAwayTeam;
        public MatchInstanceIdentity? Identity;
        public CaptureSession? Session;
        public RawRealtimeTickFrame? Frame;
        public bool Closed, OwnsWriterSlot;
    }
}
