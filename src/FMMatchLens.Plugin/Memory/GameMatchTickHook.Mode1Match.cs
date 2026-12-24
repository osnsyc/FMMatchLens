using System.Collections.Concurrent;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text.Json;
using FMMatchLens.Plugin.Services;
using FMMatchLens.Plugin.Diagnostics;

namespace FMMatchLens.Plugin.Memory;

internal sealed partial class GameMatchTickHook
{
    private int[] _mode1MatchStageRvas = Array.Empty<int>();
    private string _mode1MatchBuildName = "unknown", _mode1MatchBuildSha256 = "unknown";
    private GameMatchStageResolution? _mode1MatchStageResolution;
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate ulong Mode1MatchStage1Delegate(nint match, uint mode);
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate byte Mode1MatchStage2Delegate(nint match);
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate ulong Mode1MatchStageDelegate(nint match);
    private readonly List<NativeDetourHandle> _mode1MatchDetours = new();
    // Keep callbacks and trampolines rooted, including partial installation failures.
    private Delegate[]? _mode1MatchCallbacks;
    private Mode1MatchStage1Delegate? _mode1MatchOriginal1;
    private Mode1MatchStage2Delegate? _mode1MatchOriginal2;
    private Mode1MatchStageDelegate? _mode1MatchOriginal3, _mode1MatchOriginal4;
    private volatile bool _matchStageHooksEnabled;
    private int _activeMode1MatchHooks;
    private readonly ConcurrentDictionary<nint, Mode1MatchState> _mode1MatchInstances = new();
    private readonly object _mode1MatchCreationGate = new();
    private int _mode1MatchWriters, _mode1MatchPeakWriters;
    private long _mode1MatchCapacityDrops, _mode1MatchConcurrentSkips, _mode1MatchLastReport;
    private string? _mode1MatchLastInventory;
    private readonly long[] _mode1MatchForwardOnly = new long[4];
    [ThreadStatic] private static Mode1MatchScope? _mode1MatchScope;
    [ThreadStatic] private static Mode0StageObservation _mode0StageObservation;

    private struct Mode0StageObservation
    {
        public GameMatchTickHook? Owner;
        public nint Match;
        public int Depth;
        public int Tick;
        public byte? Stage;
    }

    private void InstallMatchStageHooks(nint module, string modulePath, GamePluginBuild build, bool knownBuild)
    {
        if (MacNative.IsMacOS)
        {
            _startup.SetStages(StartupStatus.Skipped, StartupReason.StagesWindowsOnly);
            PluginLogger.Warning("GAME_MATCH stages not installed: stage dispatcher resolver supports Windows x64 only; mode0 capture remains available.");
            return;
        }
        try
        {
            // Called only after the advance hook has been identified and installed.
            // Resolve all targets before creating any stage detour; never guess an RVA.
            if (!GameMatchStageResolver.TryResolve(module, modulePath, build.MatchTickHookRva, out var resolved, out var failure))
            {
                _startup.SetStages(StartupStatus.Failed, StartupReason.StageResolutionFailed);
                PluginLogger.Warning($"GAME_MATCH stages not installed: method={GameMatchStageResolution.Method}, advanceRva=0x{build.MatchTickHookRva:X}, sha256={build.Sha256}, reason={failure}; mode0 capture remains available.");
                return;
            }
            _mode1MatchStageResolution = resolved;
            _mode1MatchStageRvas = resolved.StageRvas;
            _mode1MatchBuildName = build.Distribution;
            _mode1MatchBuildSha256 = build.Sha256;
            PluginLogger.Info($"GAME_MATCH mode1 stage targets resolved: method={GameMatchStageResolution.Method}, build={build.Distribution}, knownBuild={knownBuild}, advanceRva=0x{resolved.AdvanceRva:X}, stage1CallRva=0x{resolved.Stage1CallRva:X}, dispatcherRva=0x{resolved.DispatchRva:X}, jumpTableRva=0x{resolved.JumpTableRva:X}, inlineStage5Rva=0x{resolved.InlineStage5Rva:X}, stageRvas=[{string.Join(",", resolved.StageRvas.Select(r => $"0x{r:X}"))}].");
            if (!knownBuild)
                PluginLogger.Warning("GAME_MATCH mode1 stage addresses passed structural AOB checks on an unknown build; this does not verify all match/player memory offsets.");
            _mode1MatchCallbacks = new Delegate[] { new Mode1MatchStage1Delegate(Mode1MatchStage1Hook), new Mode1MatchStage2Delegate(Mode1MatchStage2Hook),
                new Mode1MatchStageDelegate(Mode1MatchStage3Hook), new Mode1MatchStageDelegate(Mode1MatchStage4Hook) };
            for (var i = 0; i < 4; i++)
            {
                var address = module + _mode1MatchStageRvas[i];
                HookInstallDiagnostics.ValidateEntry(address);
                var detour = i switch
                {
                    0 => NativeDetourHandle.Create(address, (Mode1MatchStage1Delegate)_mode1MatchCallbacks[i]),
                    1 => NativeDetourHandle.Create(address, (Mode1MatchStage2Delegate)_mode1MatchCallbacks[i]),
                    _ => NativeDetourHandle.Create(address, (Mode1MatchStageDelegate)_mode1MatchCallbacks[i])
                };
                _mode1MatchDetours.Add(detour);
                switch (i)
                {
                    case 0: _mode1MatchOriginal1 = detour.GenerateTrampoline<Mode1MatchStage1Delegate>(); break;
                    case 1: _mode1MatchOriginal2 = detour.GenerateTrampoline<Mode1MatchStage2Delegate>(); break;
                    case 2: _mode1MatchOriginal3 = detour.GenerateTrampoline<Mode1MatchStageDelegate>(); break;
                    case 3: _mode1MatchOriginal4 = detour.GenerateTrampoline<Mode1MatchStageDelegate>(); break;
                }
                if (detour.TrampolinePtr == 0) throw new InvalidOperationException("Null mode1 stage trampoline.");
                detour.Apply();
                PluginLogger.Info($"GAME_MATCH stage hook installed: stage={i + 1}, rva=0x{_mode1MatchStageRvas[i]:X}, trampoline={FormatPointer(detour.TrampolinePtr)}.");
            }
            _matchStageHooksEnabled = true;
            _startup.SetStages(StartupStatus.Passed);
            if (_captureOptions.CaptureDetailedMatches)
                PluginLogger.Info("GAME_MATCH mode1 capture enabled: post-stage 1-4, motion every observed tick, nonMotionIntervalTicks=40, preLockThroughTick=1024, shared competition archive catalog; realtime remains live-only.");
        }
        catch (Exception ex)
        {
            // Installed callbacks still forward through their original trampoline.
            // Avoid automatic reinstallation after an uncertain provider failure.
            _matchStageHooksEnabled = false;
            _startup.SetStages(StartupStatus.Failed, StartupReason.StageInstallFailed);
            PluginLogger.Warning($"GAME_MATCH mode1 stage installation failed; capture disabled, installed callbacks forward only; restart required. {ex}");
        }
    }

    private Mode1MatchState? GetMode1MatchState(nint match)
    {
        if (_mode1MatchInstances.TryGetValue(match, out var state)) return state;
        lock (_mode1MatchCreationGate)
        {
            if (_mode1MatchInstances.TryGetValue(match, out state)) return state;
            if (_mode1MatchInstances.Count >= 512)
                foreach (var pair in _mode1MatchInstances)
                {
                    if (!Monitor.TryEnter(pair.Value.Gate)) continue;
                    try { if (pair.Value.Session is null && !pair.Value.OwnsWriter) _mode1MatchInstances.TryRemove(pair.Key, out _); }
                    finally { Monitor.Exit(pair.Value.Gate); }
                    if (_mode1MatchInstances.Count < 448) break;
                }
            if (_mode1MatchInstances.Count >= 512) { Interlocked.Increment(ref _mode1MatchCapacityDrops); return null; }
            state = new Mode1MatchState();
            _mode1MatchInstances[match] = state;
            return state;
        }
    }

    private readonly record struct Mode1MatchNativeReturn(long ReturnedTimestamp, long InnerManagedTicks,
        byte? ExecutedStage = null, int StageTick = -1);

    private Mode1MatchNativeReturn InvokeWithMode1MatchScope(MatchUpdateDelegate original, nint match, uint mode, int targetTick, DateTimeOffset startedAtUtc)
    {
        if (!_matchStageHooksEnabled || mode != 1 || !_captureOptions.CaptureDetailedMatches)
        {
            long transitionTicks = 0;
            if (mode != 1 && _mode1MatchInstances.TryGetValue(match, out var prior) && prior.Session is not null)
            {
                var transitionStarted = PerformanceTimestamp;
                if (Monitor.TryEnter(prior.Gate))
                {
                    try { if (prior.Session is not null) CloseMode1MatchStream(prior, $"mode_changed_to_{mode}"); }
                    finally { Monitor.Exit(prior.Gate); }
                }
                else if (_hookPerformance.Active) Interlocked.Increment(ref prior.Conflicts);
                transitionTicks = PerformanceTimestamp - transitionStarted;
            }
            var enclosing = _mode1MatchScope; _mode1MatchScope = null;
            var enclosingMode0 = _mode0StageObservation;
            _mode0StageObservation = mode == 0 && _matchStageHooksEnabled
                ? new Mode0StageObservation { Owner = this, Match = match }
                : default;
            long returnedAt;
            try
            {
                original(match, mode, targetTick);
                returnedAt = PerformanceTimestamp;
                return new(returnedAt, transitionTicks, _mode0StageObservation.Stage, _mode0StageObservation.Tick);
            }
            finally
            {
                _mode0StageObservation = enclosingMode0;
                _mode1MatchScope = enclosing;
            }
        }
        var setupStarted = PerformanceTimestamp;
        var previous = _mode1MatchScope;
        Mode1MatchScope? scope = null;
        Mode1MatchState? state = null;
        var entered = false;
        try
        {
            state = GetMode1MatchState(match);
            entered = state is not null && Monitor.TryEnter(state.Gate);
            if (!entered || previous is { Owner: var owner } && ReferenceEquals(owner, this) && previous.Match == match)
            {
                Interlocked.Increment(ref _mode1MatchConcurrentSkips);
                if (_hookPerformance.Active && state is not null) Interlocked.Increment(ref state.Conflicts);
            }
            else
            {
                scope = new Mode1MatchScope(this, match, state!, targetTick, startedAtUtc);
                _mode1MatchScope = scope;
                using var memory = VirtualMemory.BeginReadScope();
                if (_memoryReader.TryReadInt32(match + Offsets.GameMatch.Tick, out var entryTick)) scope.EntryTick = entryTick;
                else if (_hookPerformance.Active) state!.Coverage.ReadFailures++;
                if (_hookPerformance.Active) state!.OuterCalls++;
            }
        }
        catch (Exception ex) { QueueDiagnostic(DiagnosticSeverity.Warning, $"GAME_MATCH mode1 scope setup failed: {ex.Message}"); }
        var setupTicks = PerformanceTimestamp - setupStarted;
        var nativeAdvanceStarted = PerformanceTimestamp;
        var returned = false;
        long nativeReturned = 0, insideOriginalTicks = 0;
        var nativeReturnedAtUtc = default(DateTimeOffset);
        var enclosingMode0Scope = _mode0StageObservation;
        try
        {
            // Suppress an enclosing scope for nested mode1 calls not owned here.
            _mode1MatchScope = scope;
            _mode0StageObservation = default;
            original(match, mode, targetTick);
            nativeReturned = PerformanceTimestamp;
            if (_hookPerformance.Active) nativeReturnedAtUtc = DateTimeOffset.UtcNow;
            insideOriginalTicks = scope?.ManagedTicks ?? 0;
            returned = true;
        }
        finally
        {
            var finalStarted = PerformanceTimestamp;
            try
            {
                if (scope is not null)
                {
                    using var memory = VirtualMemory.BeginReadScope();
                    if (returned && _memoryReader.TryReadUInt32(match + Offsets.GameMatch.RatingBaseCondition, out var finalFlags))
                        scope.State.Coverage.Finished |= (finalFlags & 4) != 0;
                    if (returned)
                    {
                        try { CaptureMode1MatchPoint(scope, "outer_return", finalRefresh: true); }
                        catch (Exception ex)
                        {
                            if (_hookPerformance.Active) scope.State.Coverage.CaptureFailures++;
                            QueueDiagnostic(DiagnosticSeverity.Warning, $"GAME_MATCH mode1 final snapshot failed: {ex.Message}");
                        }
                    }
                    else if (_hookPerformance.Active) scope.State.Coverage.CaptureFailures++;
                    if (_hookPerformance.Active)
                    {
                        scope.State.LastTargetTick = targetTick;
                        scope.State.LastReturnedAtUtc = nativeReturnedAtUtc;
                        // Snapshot known managed work before finalization/logging.
                        scope.State.InnerManagedTicks += scope.ManagedTicks + setupTicks;
                        var profile = _hookPerformance;
                        profile.Exit = PerformanceTimestamp;
                        profile.NativeTicks = Math.Max(0, finalStarted - nativeAdvanceStarted - scope.ManagedTicks);
                        profile.AllocatedBytes = Math.Max(0, GC.GetAllocatedBytesForCurrentThread() - profile.AllocationStart);
                        scope.State.OuterOriginalWallTicks += Math.Max(0, finalStarted - nativeAdvanceStarted);
                        scope.State.Performance!.Observe(profile);
                    }
                    if (scope.State.Coverage.Finished || !returned) CloseMode1MatchStream(scope.State, returned ? "finished" : "native_exception");
                    else PublishMode1MatchProgress(scope.State, true);
                }
            }
            catch (Exception ex) { QueueDiagnostic(DiagnosticSeverity.Warning, $"GAME_MATCH mode1 outer capture failed: {ex.Message}"); }
            finally
            {
                _mode1MatchScope = previous;
                _mode0StageObservation = enclosingMode0Scope;
                if (entered) Monitor.Exit(state!.Gate);
                if (_hookPerformance.Active && scope is not null) scope.ManagedTicks += setupTicks + PerformanceTimestamp - finalStarted;
            }
        }
        return new(nativeReturned, setupTicks + insideOriginalTicks);
    }

    private readonly record struct Mode1MatchStageCall(Mode1MatchScope? Scope, long EnteredAt, int Before,
        bool Outermost, bool Mode0 = false);

    private Mode1MatchStageCall EnterMode1MatchStage(nint match)
    {
        var started = PerformanceTimestamp;
        Interlocked.Increment(ref _activeMode1MatchHooks);
        var scope = _mode1MatchScope;
        if (ReferenceEquals(_mode0StageObservation.Owner, this) && _mode0StageObservation.Match == match)
        {
            var outermost = _mode0StageObservation.Depth++ == 0;
            var before = -1;
            if (outermost)
            {
                try
                {
                    VirtualMemory.InvalidateActiveReadScopes();
                    using var memory = VirtualMemory.BeginReadScope();
                    if (_memoryReader.TryReadInt32(match + Offsets.GameMatch.Tick, out var tick)) before = tick;
                }
                catch (Exception ex)
                {
                    QueueDiagnostic(DiagnosticSeverity.Warning, $"GAME_MATCH mode0 stage entry failed: {ex.Message}");
                }
            }
            return new(null, started, before, outermost, Mode0: true);
        }
        if (scope is null || !ReferenceEquals(scope.Owner, this) || scope.Match != match) return default;
        try
        {
            var outermost = scope.Depth++ == 0;
            VirtualMemory.InvalidateActiveReadScopes();
            using var memory = VirtualMemory.BeginReadScope();
            if (!_memoryReader.TryReadInt32(match + Offsets.GameMatch.Tick, out var before))
            {
                if (_hookPerformance.Active) scope.State.Coverage.ReadFailures++;
                before = -1;
            }
            // A change since the previous stage can expose the final inline-stage5
            // state. Interior ticks remain gaps; never synthesize them.
            if (outermost && scope.State.Session is not null && before > scope.State.Coverage.LastTick)
            {
                if (_hookPerformance.Active) scope.State.Coverage.EntryObservations++;
                CaptureMode1MatchPoint(scope, "stage_entry");
            }
            return new(scope, started, before, outermost);
        }
        catch (Exception ex)
        {
            if (_hookPerformance.Active) scope.State.Coverage.CaptureFailures++;
            QueueDiagnostic(DiagnosticSeverity.Warning, $"GAME_MATCH mode1 stage entry failed: {ex.Message}");
            return new(scope, started, -1, false);
        }
    }

    private void ExitMode1MatchStage(in Mode1MatchStageCall call, int stage, long nativeStarted, ulong result, bool succeeded)
    {
        var nativeEnded = PerformanceTimestamp;
        try
        {
            if (call.Mode0)
            {
                _mode0StageObservation.Depth--;
                if (succeeded && call.Outermost && call.Before >= 0)
                {
                    using var mode0Memory = VirtualMemory.BeginReadScope();
                    if (_memoryReader.TryReadInt32(_mode0StageObservation.Match + Offsets.GameMatch.Tick, out var mode0After) &&
                        mode0After == call.Before + 1)
                    {
                        _mode0StageObservation.Tick = mode0After;
                        _mode0StageObservation.Stage = (byte)stage;
                    }
                }
                return;
            }
            if (call.Scope is not { } scope)
            {
                if (_hookPerformance.Active) Interlocked.Increment(ref _mode1MatchForwardOnly[stage - 1]);
                return;
            }
            scope.Depth--;
            if (!succeeded)
            {
                if (_hookPerformance.Active) scope.State.Coverage.CaptureFailures++;
                return;
            }
            using var memory = VirtualMemory.BeginReadScope();
            if (!_memoryReader.TryReadInt32(scope.Match + Offsets.GameMatch.Tick, out var after))
            {
                if (_hookPerformance.Active) scope.State.Coverage.ReadFailures++;
                return;
            }
            if (!call.Outermost)
            {
                if (_hookPerformance.Active)
                {
                    scope.State.Coverage.ObserveStage(stage, call.Before, after, nativeEnded - nativeStarted, (byte)result);
                    scope.State.Coverage.NestedCalls++;
                }
                return;
            }
            if (after > call.Before)
                CaptureMode1MatchPoint(scope, $"stage{stage}_return",
                    executedStage: call.Before >= 0 && after == call.Before + 1 ? (byte)stage : null);
            // Identity reset inside CaptureMode1MatchPoint must precede this count.
            scope.State.Coverage.ObserveStage(stage, call.Before, after, nativeEnded - nativeStarted, (byte)result);
            PublishMode1MatchProgress(scope.State, false);
        }
        catch (Exception ex)
        {
            if (_hookPerformance.Active && call.Scope is { } scope) scope.State.Coverage.CaptureFailures++;
            QueueDiagnostic(DiagnosticSeverity.Warning, $"GAME_MATCH mode1 stage post-read failed: stage={stage}, {ex.Message}");
        }
        finally
        {
            if (_hookPerformance.Active && call.Scope is { } scope)
            {
                var managed = Math.Max(0, nativeStarted - call.EnteredAt) + PerformanceTimestamp - nativeEnded;
                scope.ManagedTicks += managed;
                scope.State.Coverage.StageManagedTicks[stage - 1] += managed;
            }
            Interlocked.Decrement(ref _activeMode1MatchHooks);
        }
    }

    private ulong Mode1MatchStage1Hook(nint match, uint mode)
    {
        var call = EnterMode1MatchStage(match); var started = PerformanceTimestamp;
        ulong result = 0; var succeeded = false;
        try { result = _mode1MatchOriginal1!(match, mode); succeeded = true; return result; }
        finally { ExitMode1MatchStage(call, 1, started, result, succeeded); }
    }
    private byte Mode1MatchStage2Hook(nint match)
    {
        var call = EnterMode1MatchStage(match); var started = PerformanceTimestamp;
        byte result = 0; var succeeded = false;
        try { result = _mode1MatchOriginal2!(match); succeeded = true; return result; }
        finally { ExitMode1MatchStage(call, 2, started, result, succeeded); }
    }
    private ulong Mode1MatchStage3Hook(nint match)
    {
        var call = EnterMode1MatchStage(match); var started = PerformanceTimestamp;
        ulong result = 0; var succeeded = false;
        try { result = _mode1MatchOriginal3!(match); succeeded = true; return result; }
        finally { ExitMode1MatchStage(call, 3, started, result, succeeded); }
    }
    private ulong Mode1MatchStage4Hook(nint match)
    {
        var call = EnterMode1MatchStage(match); var started = PerformanceTimestamp;
        ulong result = 0; var succeeded = false;
        try { result = _mode1MatchOriginal4!(match); succeeded = true; return result; }
        finally { ExitMode1MatchStage(call, 4, started, result, succeeded); }
    }

    private void CaptureMode1MatchPoint(Mode1MatchScope scope, string source, bool finalRefresh = false,
        byte? executedStage = null)
    {
        var state = scope.State;
        var identityStarted = PerformanceTimestamp;
        if (!TryCaptureTickRecord(scope.Match, 1, out var record, out var home, out var away))
        {
            if (_hookPerformance.Active) state.Coverage.ReadFailures++;
            return;
        }
        if (source == "outer_return" && state.Session is null && record.Tick == scope.EntryTick && !record.FinishedByFlags) return;
        var observation = ObserveInstanceIdentity(record);
        record = record with { InstanceGeneration = observation.Generation, Identity = observation.Identity,
            ExecutedStage = executedStage };
        _hookPerformance.IdentityTicks += PerformanceTimestamp - identityStarted;
        if (_hookPerformance.Active) _hookPerformance.Generation = record.InstanceGeneration;
        if (state.Generation != record.InstanceGeneration)
        {
            if (state.Session is not null) CloseMode1MatchStream(state, "identity_changed");
            state.Reset(record.InstanceGeneration, scope.StartedAtUtc, scope.EntryTick);
        }
        if (_hookPerformance.Active) state.Identity = record.Identity;
        state.Coverage.Finished |= record.FinishedByFlags;
        if (record.IsTerminal || state.Closed || record.Identity is not { HasTeams: true }) return;
        if (!MatchCaptureRules.AllowsBackgroundMatch(_captureOptions, record.Identity, 1))
        {
            // Team types may become available after the first observation; discard an already opened writer too.
            if (state.Session is not null) CloseMode1MatchStream(state, "capture_mode_excluded");
            return;
        }
        if (_activeSession is { } live && (live.Animated == scope.Match || live.Simulation == scope.Match))
        { if (state.Session is not null) CloseMode1MatchStream(state, "live_related"); return; }
        if (!state.Coverage.WantsFrame(record.Tick, finalRefresh && record.FinishedByFlags)) return;
        if (state.Session is null)
        {
            var writers = Interlocked.Increment(ref _mode1MatchWriters);
            int peak;
            while (writers > (peak = Volatile.Read(ref _mode1MatchPeakWriters)) &&
                   Interlocked.CompareExchange(ref _mode1MatchPeakWriters, writers, peak) != peak) { }
            state.OwnsWriter = true;
            try
            {
                var timeline = _timeline.CreateMode1MatchTimeline();
                state.Session = new CaptureSession(scope.Match, 0, record.InstanceGeneration, 0, record.Identity, timeline,
                    GetTacticalSampler(scope.Match, record.InstanceGeneration));
                state.Frame = new RawRealtimeTickFrame(-1);
                timeline.Begin(scope.Match);
            }
            catch
            {
                state.Closed = true;
                try { state.Session?.Timeline.DiscardBackgroundMatch(); state.Session?.Timeline.CloseBackgroundMatch(); state.Session?.Momentum.Dispose(); }
                finally { state.Session = null; state.Frame = null; state.OwnsWriter = false; Interlocked.Decrement(ref _mode1MatchWriters); }
                throw;
            }
            if (PluginLogger.IsDebugEnabled)
                QueueDiagnostic(DiagnosticSeverity.Debug, $"GAME_MATCH mode1 capture started: generation={state.Generation}, match={FormatPointer(scope.Match)}, tick={record.Tick}, entryTick={scope.EntryTick}, targetTick={scope.TargetTick}, source={source}, identity={JsonSerializer.Serialize(record.Identity)}.");
        }
        var slow = state.Sampler.ShouldSample(record.Tick, record.Tick <= PreLockCaptureMaxTick, record.FinishedByFlags);
        if (finalRefresh && record.FinishedByFlags) state.Session.PomUid = null;
        if (slow && (record.CapturedTimestamp >= state.MetadataAt || record.FinishedByFlags))
        {
            state.MetadataAt = record.CapturedTimestamp + Stopwatch.Frequency;
            var metadataStarted = PerformanceTimestamp;
            try { CaptureMetadataPayload(state.Session, record, ReadMatchDate(scope.Match))?.Invoke(); }
            catch (Exception ex)
            {
                if (_hookPerformance.Active) state.MetadataFailures++;
                QueueDiagnostic(DiagnosticSeverity.Warning, $"GAME_MATCH mode1 metadata unavailable: generation={state.Generation}, {ex.Message}");
            }
            finally { _hookPerformance.MetadataTicks += PerformanceTimestamp - metadataStarted; }
        }
        if (!TryCaptureRealtimeFrame(record, home, away, state.Session, state.Frame, state.Sampler, slow))
        {
            if (_hookPerformance.Active) state.Coverage.CaptureFailures++;
            return;
        }
        state.Home = home; state.Away = away;
        state.HomeTeam = record.HomeTeam; state.AwayTeam = record.AwayTeam;
        state.Coverage.Accepted(record.Tick, record.FinishedByFlags);
        state.Motion?.Observe(state.Frame!);
        if (_hookPerformance.Active) state.LastSource = source;
    }

    private void CloseMode1MatchStream(Mode1MatchState state, string reason)
    {
        state.Closed = true;
        var session = state.Session;
        if (session is null)
        {
            if (state.OwnsWriter) { state.OwnsWriter = false; Interlocked.Decrement(ref _mode1MatchWriters); }
            return;
        }
        state.Session = null;
        try
        {
            if (reason is "schedule_mismatch" or "capture_mode_excluded")
            {
                session.Timeline.DiscardBackgroundMatch();
                return;
            }
            var generation = state.Generation;
            var complete = state.Coverage.Complete && state.Conflicts == 0 && reason == "finished";
            var writeStatus = PluginLogger.IsDebugEnabled ? CaptureMode1MatchStatus(state, session, reason, complete) : null;
            session.CompleteArchive(path =>
            {
                var coverage = "";
                if (writeStatus is not null)
                {
                    writeStatus(path);
                    RegisterCaptureSidecar(session.Animated, generation, path);
                    coverage = $", complete={complete}";
                }
                QueueDiagnostic(DiagnosticSeverity.Info, $"GAME_MATCH mode1 archived: generation={generation}, path={path}{coverage}, reason={reason}.");
            });
        }
        catch (Exception ex)
        {
            if (_hookPerformance.Active) state.Coverage.CaptureFailures++;
            QueueDiagnostic(DiagnosticSeverity.Warning, $"GAME_MATCH mode1 archive close failed: generation={state.Generation}, reason={reason}, {ex.Message}");
            if (session.Timeline.CompletedArchivePath is null) session.Timeline.DiscardBackgroundMatch();
        }
        finally { session.Timeline.CloseBackgroundMatch(); session.Momentum.Dispose(); state.Frame = null;
            if (state.OwnsWriter) { state.OwnsWriter = false; Interlocked.Decrement(ref _mode1MatchWriters); } }
        PublishMode1MatchProgress(state, true);
    }

    private void StopMode1MatchHooks()
    {
        _matchStageHooksEnabled = false;
        foreach (var detour in _mode1MatchDetours) detour.Dispose();
        SpinWait.SpinUntil(() => Volatile.Read(ref _activeMode1MatchHooks) == 0);
        foreach (var state in _mode1MatchInstances.Values) lock (state.Gate) CloseMode1MatchStream(state, "plugin_stop");
        _mode1MatchInstances.Clear();
        _mode1MatchDetours.Clear(); _mode1MatchCallbacks = null;
        _mode1MatchOriginal1 = null; _mode1MatchOriginal2 = null; _mode1MatchOriginal3 = _mode1MatchOriginal4 = null;
    }

    private sealed class Mode1MatchScope(GameMatchTickHook owner, nint match, Mode1MatchState state, int targetTick, DateTimeOffset startedAtUtc)
    {
        public readonly GameMatchTickHook Owner = owner;
        public readonly nint Match = match;
        public readonly Mode1MatchState State = state;
        public readonly int TargetTick = targetTick;
        public readonly DateTimeOffset StartedAtUtc = startedAtUtc;
        public int Depth, EntryTick = -1;
        public long ManagedTicks;
    }
    private sealed class Mode1MatchState
    {
        public readonly object Gate = new();
        public Mode1MatchStageCoverage Coverage = new();
        public HookPerformanceMetrics? Performance = PluginLogger.IsDebugEnabled ? new() : null;
        public Mode1MatchMotionEvidence? Motion = PluginLogger.IsDebugEnabled ? new() : null;
        public BackgroundMatchFrameSampler Sampler = new();
        public CaptureSession? Session;
        public RawRealtimeTickFrame? Frame;
        public MatchInstanceIdentity? Identity;
        public long Generation, MetadataAt, NextProgressAt, InnerManagedTicks, OuterCalls, Conflicts, OuterOriginalWallTicks, MetadataFailures;
        public int InitialEntryTick, LastTargetTick;
        public nint HomeTeam, AwayTeam;
        public TeamTickSnapshot Home, Away;
        public bool Closed, OwnsWriter;
        public string? Progress, LastReportedProgress, LastSource;
        public DateTimeOffset StartedAtUtc, LastReturnedAtUtc;
        public void Reset(long generation, DateTimeOffset started, int entryTick)
        {
            // Stage counters from the first entry precede identity observation.
            if (Generation != 0)
            {
                Coverage = new();
                Sampler = new();
                if (PluginLogger.IsDebugEnabled)
                {
                    Performance = new();
                    Motion = new();
                    OuterCalls = 1;
                    InnerManagedTicks = Conflicts = OuterOriginalWallTicks = MetadataFailures = 0;
                }
            }
            Generation = generation; StartedAtUtc = started; InitialEntryTick = entryTick; Closed = false;
            MetadataAt = 0; HomeTeam = AwayTeam = 0;
        }
    }

    private sealed class Mode1MatchMotionEvidence
    {
        public long PlayerSamples { get; private set; }
        public long OnPitchSamples { get; private set; }
        public long EmptyPlayerFrames { get; private set; }
        public long NonFinitePlayerSamples { get; private set; }
        public long BallHolderFrames { get; private set; }
        public long BallChangedFrames { get; private set; }
        public long PlayerChangedSamples { get; private set; }
        private readonly (long Id, float X, float Y)[] _previous = new (long, float, float)[RawRealtimeTickFrame.MaxPlayers];
        private (int X, int Y, int Z)? _ball;
        public void Observe(RawRealtimeTickFrame frame)
        {
            if (frame.PlayerCount == 0) EmptyPlayerFrames++;
            if (frame.BallHolderPlayerId != 0) BallHolderFrames++;
            var ball = (frame.BallXCentimeters, frame.BallYCentimeters, frame.BallZCentimeters);
            if (_ball.HasValue && _ball.Value != ball) BallChangedFrames++;
            _ball = ball;
            for (var i = 0; i < frame.PlayerCount; i++)
            {
                var player = frame.Players[i]; PlayerSamples++;
                if (player.IsOnPitch) OnPitchSamples++;
                if (!float.IsFinite(player.X) || !float.IsFinite(player.Y)) NonFinitePlayerSamples++;
                if ((uint)player.Slot >= _previous.Length) continue;
                var old = _previous[player.Slot];
                if (old.Id == player.PlayerId && (old.X != player.X || old.Y != player.Y)) PlayerChangedSamples++;
                _previous[player.Slot] = (player.PlayerId, player.X, player.Y);
            }
        }
    }
}
