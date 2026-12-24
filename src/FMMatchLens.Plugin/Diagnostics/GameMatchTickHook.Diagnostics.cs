using System.Collections.Concurrent;
using System.Diagnostics;
using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using FMMatchLens.Plugin.Diagnostics;

namespace FMMatchLens.Plugin.Memory;

internal sealed partial class GameMatchTickHook
{
    private static long PerformanceTimestamp => _hookPerformance.Active ? Stopwatch.GetTimestamp() : 0;

    private const int AdvanceDiagnosticIntervalSeconds = 5;
    private const int AdvanceDiagnosticCapacity = 512;
    private readonly ConcurrentDictionary<nint, AdvanceDiagnostic> _advanceDiagnostics = new();
    private readonly object _advanceDiagnosticCreationGate = new();
    private long _lastAdvanceDiagnosticReport;
    private long _advanceDiagnosticDrops;
    private long _reportedAdvanceDiagnosticDrops;
    private string? _lastAdvanceInventory;
    private readonly ConcurrentQueue<string> _advanceDiagnosticEvents = new();
    private int _advanceDiagnosticEventCount;

    // Observe on the native caller, while its match is still valid. The drain
    // only formats managed snapshots; it never follows background match pointers.
    private void ObserveAdvanceDiagnostic(nint match, uint mode, int targetTick, GameMatchTickRecord? record,
        AdvanceCallTiming? callTiming = null)
    {
        try
        {
            if (!_advanceDiagnostics.TryGetValue(match, out var state))
            {
                lock (_advanceDiagnosticCreationGate)
                {
                    if (!_advanceDiagnostics.TryGetValue(match, out state))
                    {
                        if (_advanceDiagnostics.Count >= AdvanceDiagnosticCapacity)
                        {
                            Interlocked.Increment(ref _advanceDiagnosticDrops);
                            return;
                        }
                        state = new AdvanceDiagnostic();
                        _advanceDiagnostics[match] = state;
                    }
                }
            }
            lock (state)
            {
                var now = Stopwatch.GetTimestamp();
                var timing = callTiming ?? new AdvanceCallTiming(now, now, DateTimeOffset.UtcNow);
                if (record is { IsTerminal: false } incoming && incoming.InstanceGeneration != state.Generation)
                {
                    if (state.Calls > 0) QueueAdvanceDiagnosticEvent(match, state, now, "identity_replaced");
                    state.Calls = state.Mode0 = state.Mode1 = state.Mode2 = state.OtherModes = state.TargetUnlimited = 0;
                    state.Generation = incoming.InstanceGeneration;
                    state.Metadata = "unknown";
                    state.CaptureSidecarPath = null;
                    state.RefreshAt = 0;
                    state.LastRecord = state.LastActiveRecord = null;
                    state.FirstTimestamp = state.NativeTotalTicks = state.NativeMaxTicks = 0;
                    state.StartedAtUtc = default;
                    state.CompletedTiming = null;
                    state.Performance = new HookPerformanceMetrics();
                    state.CompletedPerformance = null;
                }
                if (state.Calls == 0 || timing.StartedTimestamp < state.FirstTimestamp)
                {
                    state.FirstTimestamp = timing.StartedTimestamp;
                    state.StartedAtUtc = timing.StartedAtUtc;
                }
                state.NativeTotalTicks += timing.NativeTicks;
                state.NativeMaxTicks = Math.Max(state.NativeMaxTicks, timing.NativeTicks);
                state.LastSeen = now;
                state.Calls++;
                switch (mode)
                {
                    case 0: state.Mode0++; break;
                    case 1: state.Mode1++; break;
                    case 2: state.Mode2++; break;
                    default: state.OtherModes++; break;
                }
                state.Mode = mode;
                state.TargetTick = targetTick;
                state.TargetUnlimited += mode == 1 && targetTick == -1 ? 1 : 0;
                state.Status = record is null ? "invalid_or_unreadable" :
                    record.Value.IsTerminal ? "teams_cleared" : record.Value.FinishedByFlags ? "finished" : "active";
                if (record is not { } value)
                {
                    if (state.Calls == 1) QueueAdvanceDiagnosticEvent(match, state, now, "started");
                    return;
                }
                var becameFinished = value.FinishedByFlags && state.CompletedTiming is null;
                if (becameFinished)
                    state.CompletedTiming = BuildAdvanceTiming(state, timing.ReturnedTimestamp, timing.ReturnedAtUtc);
                state.LastRecord = value;
                if (value.IsTerminal)
                {
                    // Preserve last readable metadata, but never lose timing/end evidence.
                    if (state.Calls == 1) QueueAdvanceDiagnosticEvent(match, state, now, "started");
                    if (becameFinished) QueueAdvanceDiagnosticEvent(match, state, now, "finished");
                    return;
                }
                state.LastActiveRecord = value;
                if (!PluginLogger.IsDebugEnabled) return;
                if (now < state.RefreshAt && !becameFinished) return;
                state.RefreshAt = now + Stopwatch.Frequency * AdvanceDiagnosticIntervalSeconds;
                try
                {
                    state.Metadata = $"home=[{DescribeDiagnosticTeam(value.HomeTeam)}], " +
                        $"away=[{DescribeDiagnosticTeam(value.AwayTeam)}], " +
                        $"matchDate={DiagnosticText(ReadMatchDate(match))}";
                }
                catch { Interlocked.Increment(ref _advanceDiagnosticDrops); }
                if (state.Calls == 1) QueueAdvanceDiagnosticEvent(match, state, now, "started");
                if (becameFinished) QueueAdvanceDiagnosticEvent(match, state, now, "finished");
            }
        }
        catch (Exception)
        {
            // Optional diagnostics must not interrupt capture or escape the hook.
            Interlocked.Increment(ref _advanceDiagnosticDrops);
        }
    }

    private void QueueAdvanceDiagnosticEvent(nint match, AdvanceDiagnostic state, long now, string reason)
    {
        if (!PluginLogger.IsDebugEnabled) return;
        if (reason == "performance_finished" && state.CaptureSidecarPath is not null) return;
        if (Interlocked.Increment(ref _advanceDiagnosticEventCount) > AdvanceDiagnosticCapacity)
        {
            Interlocked.Decrement(ref _advanceDiagnosticEventCount);
            Interlocked.Increment(ref _advanceDiagnosticDrops);
            return;
        }
        try
        {
            // Freeze managed values before this address can represent another match.
            _advanceDiagnosticEvents.Enqueue(FormatAdvanceDiagnostic(match, state, now, reason == "performance_finished") + $" event={reason}.");
        }
        catch
        {
            Interlocked.Decrement(ref _advanceDiagnosticEventCount);
            throw;
        }
    }

    private static string FormatAdvanceDiagnostic(nint address, AdvanceDiagnostic state, long now, bool includePerformance = false)
    {
        var record = state.LastRecord;
        var active = state.LastActiveRecord;
        var age = Math.Max(0, now - state.LastSeen) / (double)Stopwatch.Frequency;
        var timing = state.CompletedTiming ?? BuildAdvanceTiming(state, now, null);
        return $"[Advance] GAME_MATCH advance instance: address={FormatPointer(address)}, generation={state.Generation}, " +
            $"status={state.Status}, ageSeconds={age:0.0}, calls={state.Calls}, mode={state.Mode}, targetTick={state.TargetTick}, " +
            $"startedAtUtc={timing.StartedAtUtc:O}, finishedAtUtc={timing.FinishedAtUtc?.ToString("O", CultureInfo.InvariantCulture) ?? "pending"}, " +
            $"elapsedMs={timing.ElapsedMilliseconds.ToString("F3", CultureInfo.InvariantCulture)}, " +
            $"nativeTotalMs={timing.NativeTotalMilliseconds.ToString("F3", CultureInfo.InvariantCulture)}, " +
            $"nativeAvgMs={timing.NativeAverageMilliseconds.ToString("F6", CultureInfo.InvariantCulture)}, " +
            $"nativeMaxMs={timing.NativeMaxMilliseconds.ToString("F3", CultureInfo.InvariantCulture)}, timedCalls={timing.Calls}, " +
            $"modeCounts=[0:{state.Mode0},1:{state.Mode1},2:{state.Mode2},other:{state.OtherModes}], " +
            $"mode1UnlimitedCalls={state.TargetUnlimited}, tick={record?.Tick}, displayTick={record?.DisplayTick}, " +
            $"matchPeriod={record?.MatchPeriod}, lifecycle={record?.LifecycleStateA}/{record?.LifecycleStateB}/{record?.MatchPeriod}/{record?.LifecycleStateD}, " +
            $"lastActiveScore={active?.HomeGoals}-{active?.AwayGoals}, players={active?.HomePlayerCount}/{active?.AwayPlayerCount}, " +
            $"homeTeamType={active?.Identity?.HomeTeamType?.ToString() ?? "unknown"}, awayTeamType={active?.Identity?.AwayTeamType?.ToString() ?? "unknown"}, " +
            $"homeIsHuman={active?.Identity?.HomeIsHuman?.ToString() ?? "unknown"}, awayIsHuman={active?.Identity?.AwayIsHuman?.ToString() ?? "unknown"}, " +
            (includePerformance ? $"hookPerformance={JsonSerializer.Serialize(state.CompletedPerformance ?? state.Performance.Snapshot())}, " : "") + $"{state.Metadata}.";
    }

    private void RecordHookPerformance(nint match, in HookPerformanceSample sample)
    {
        if (!_advanceDiagnostics.TryGetValue(match, out var state)) return;
        string? sidecar = null;
        HookPerformanceSnapshot? completed = null;
        lock (state)
        {
            if (state.Generation != sample.Generation || state.CompletedPerformance is not null) return;
            state.Performance.Observe(sample);
            if (sample.Finished)
            {
                state.CompletedPerformance = state.Performance.Snapshot();
                sidecar = state.CaptureSidecarPath;
                completed = state.CompletedPerformance;
                // The native finished event precedes final managed capture. This
                // second event contains the complete last callback's profile.
                QueueAdvanceDiagnosticEvent(match, state, sample.Exit, "performance_finished");
            }
        }
        if (sidecar is not null && completed is not null) SaveAdvancePerformance(sidecar, completed);
    }

    private void RegisterCaptureSidecar(nint match, long generation, string archivePath)
    {
        if (!_advanceDiagnostics.TryGetValue(match, out var state)) return;
        HookPerformanceSnapshot? completed;
        var path = archivePath + ".capture.json";
        lock (state)
        {
            if (state.Generation != generation) return;
            state.CaptureSidecarPath = path;
            completed = state.CompletedPerformance;
        }
        if (completed is not null) SaveAdvancePerformance(path, completed);
    }

    private static void SaveAdvancePerformance(string path, HookPerformanceSnapshot performance)
    {
        try
        {
            var json = JsonNode.Parse(File.ReadAllText(path))!;
            json["CapturePerformance"] = JsonSerializer.SerializeToNode(performance);
            File.WriteAllText(path, json.ToJsonString());
        }
        catch (Exception ex) { PluginLogger.Warning($"Unable to save final advance performance: path={path}, reason={ex.Message}"); }
    }

    private static AdvanceTimingSnapshot BuildAdvanceTiming(AdvanceDiagnostic state, long end, DateTimeOffset? finishedAtUtc)
    {
        var scale = 1000d / Stopwatch.Frequency;
        return new(state.StartedAtUtc, finishedAtUtc, Math.Max(0, end - state.FirstTimestamp) * scale,
            state.NativeTotalTicks * scale, state.NativeTotalTicks * scale / Math.Max(1, state.Calls),
            state.NativeMaxTicks * scale, state.Calls);
    }

    private AdvanceTimingSnapshot? GetAdvanceTiming(nint match, long generation)
    {
        if (!_advanceDiagnostics.TryGetValue(match, out var state)) return null;
        lock (state)
            return state.Generation == generation
                ? state.CompletedTiming ?? BuildAdvanceTiming(state, Stopwatch.GetTimestamp(), null) : null;
    }

    private string DescribeDiagnosticTeam(nint team)
    {
        _memoryReader.TryReadPointer(team + Offsets.Team.DbTeam, out var dbTeam);
        _memoryReader.TryReadPointer(dbTeam + Offsets.DbTeam.Club, out var club);
        var name = ReadInlineNameInstance(club, Offsets.Club.ShortName);
        var uid = TryReadDbTeamUid(team, out var teamUid) ? teamUid.ToString(CultureInfo.InvariantCulture) : "unknown";
        TryReadManagerIdentity(team, out var person, out _, out var kind, out var managerUid);
        var managerName = person == default ? null : string.Join(" ",
            ReadPersonName(person, Offsets.Person.FirstName), ReadPersonName(person, Offsets.Person.SecondName));
        var player = FirstPlayer(team);
        return $"name={DiagnosticText(name)}, uid={uid}, manager={DiagnosticText(managerName)}, " +
            $"managerUid={managerUid?.ToString(CultureInfo.InvariantCulture) ?? "unknown"}, managerKind={kind}, " +
            $"firstPlayer={DiagnosticText(player.Name)}, firstPlayerUid={player.Uid?.ToString(CultureInfo.InvariantCulture) ?? "unknown"}";
    }

    private static string DiagnosticText(string? value) => string.IsNullOrWhiteSpace(value) ? "unknown" :
        "\"" + new string(value.Take(128).Select(c => char.IsControl(c) ? ' ' : c).ToArray())
            .Replace("\\", "\\\\").Replace("\"", "\\\"") + "\"";

    private void ReportAdvanceDiagnostics(long now)
    {
        // Lifecycle evidence must survive reuse within the five-second interval.
        for (var i = 0; i < AdvanceDiagnosticCapacity && _advanceDiagnosticEvents.TryDequeue(out var message); i++)
        {
            Interlocked.Decrement(ref _advanceDiagnosticEventCount);
            PluginLogger.Debug(message);
        }
        if (now - _lastAdvanceDiagnosticReport < Stopwatch.Frequency * AdvanceDiagnosticIntervalSeconds) return;
        _lastAdvanceDiagnosticReport = now;
        var inventory = $"instances={_advanceDiagnostics.Count}, observationDrops={Interlocked.Read(ref _advanceDiagnosticDrops)}";
        if (inventory != _lastAdvanceInventory)
        { _lastAdvanceInventory = inventory; PluginLogger.Debug($"[Advance] GAME_MATCH advance inventory: {inventory}."); }
        var drops = Interlocked.Read(ref _advanceDiagnosticDrops);
        if (drops != _reportedAdvanceDiagnosticDrops)
        { _reportedAdvanceDiagnosticDrops = drops; PluginLogger.Warning($"GAME_MATCH advance diagnostic drops: total={drops}."); }
        foreach (var pair in _advanceDiagnostics)
        {
            var state = pair.Value;
            if (!Monitor.TryEnter(state)) continue;
            string? snapshot = null;
            try
            {
                var age = Math.Max(0, now - state.LastSeen) / (double)Stopwatch.Frequency;
                var role = _activeSession?.Animated == pair.Key ? "animated" :
                    _activeSession?.Simulation == pair.Key ? "simulation" : "unselected";
                var eligibility = _candidates.TryGetValue(pair.Key, out var candidate)
                    && candidate.Generation == state.Generation ? GetEligibilityReason(candidate, now) : "not_a_candidate";
                // Already on the drain thread: avoid overflowing the bounded native-hook
                // diagnostic queue when the inventory has more than 256 addresses.
                if (PluginLogger.IsDebugEnabled && state.CaptureSidecarPath is null)
                    snapshot = $"[Advance] GAME_MATCH advance progress: generation={state.Generation}, mode={state.Mode}, status={state.Status}, tick={state.LastRecord?.Tick}, calls={state.Calls}, lastActiveScore={state.LastActiveRecord?.HomeGoals}-{state.LastActiveRecord?.AwayGoals}, role={role}, eligibility={eligibility}.";
                // Pausing a live match must not reset its start time and totals.
                // Retire completed/invalid entries; active generations survive silence.
                if (age >= 60 && (state.CompletedTiming is not null || state.Status is "teams_cleared" or "invalid_or_unreadable"))
                    _advanceDiagnostics.TryRemove(pair.Key, out _);
            }
            finally { Monitor.Exit(state); }
            // Disk/console logging must not hold the lock needed by the native caller.
            if (snapshot is not null && snapshot != state.LastReportedSnapshot)
            { state.LastReportedSnapshot = snapshot; PluginLogger.Debug(snapshot); }
        }
    }

    private sealed class AdvanceDiagnostic
    {
        public long Calls, Mode0, Mode1, Mode2, OtherModes, TargetUnlimited;
        public long LastSeen, RefreshAt, Generation;
        public long FirstTimestamp, NativeTotalTicks, NativeMaxTicks;
        public DateTimeOffset StartedAtUtc;
        public AdvanceTimingSnapshot? CompletedTiming;
        public HookPerformanceMetrics Performance = new();
        public HookPerformanceSnapshot? CompletedPerformance;
        public uint Mode;
        public int TargetTick;
        public string Status = "unknown", Metadata = "unknown";
        public string? CaptureSidecarPath, LastReportedSnapshot;
        public GameMatchTickRecord? LastRecord;
        public GameMatchTickRecord? LastActiveRecord;
    }

    private sealed record AdvanceTimingSnapshot(DateTimeOffset StartedAtUtc, DateTimeOffset? FinishedAtUtc,
        double ElapsedMilliseconds, double NativeTotalMilliseconds, double NativeAverageMilliseconds,
        double NativeMaxMilliseconds, long Calls);
}
