using System.Collections.Concurrent;
using System.Diagnostics;

namespace FMMatchLens.Plugin.Memory;

internal sealed partial class GameMatchTickHook
{
    private readonly ConcurrentDictionary<nint, ScheduleFilterState> _scheduleFilterStates = new();
    private readonly object _scheduleFilterCreationGate = new();

    // Runs before native Advance and mode1 stage scopes. Missing context keeps
    // normal capture and is retried; never classify a read failure as a replay.
    private ScheduleFilterState? CheckEarlyScheduleFilter(nint match, out bool excluded)
    {
        excluded = false;
        try
        {
            using var memory = VirtualMemory.BeginReadScope();
            if (!_memoryReader.TryReadInt32(match + Offsets.GameMatch.Tick, out var tick) ||
                !_memoryReader.TryReadPointer(match + Offsets.GameMatch.HomeTeam, out var home) || home == 0 ||
                !_memoryReader.TryReadPointer(match + Offsets.GameMatch.AwayTeam, out var away) || away == 0) return null;
            var keyRead = _memoryReader.TryReadUInt64(match + Offsets.GameMatch.MatchDate, out var key);
            if (!_scheduleFilterStates.TryGetValue(match, out var state))
            {
                lock (_scheduleFilterCreationGate)
                {
                    if (!_scheduleFilterStates.TryGetValue(match, out state))
                    {
                        if (_scheduleFilterStates.Count >= 512) return null;
                        state = new();
                        _scheduleFilterStates[match] = state;
                    }
                }
            }
            lock (state)
            {
                if (home != state.Home || away != state.Away || tick < state.LastTick || keyRead && state.Key != key)
                {
                    state.Home = home; state.Away = away; state.Key = keyRead ? key : null;
                    state.Decision = MatchScheduleDecision.Unknown; state.NextAttempt = 0;
                }
                state.LastTick = tick;
                if (state.Decision == MatchScheduleDecision.Unknown && (tick <= 1 || Stopwatch.GetTimestamp() >= state.NextAttempt))
                {
                    state.NextAttempt = Stopwatch.GetTimestamp() + Stopwatch.Frequency;
                    if (TryReadMatchSchedule(home, out var homeUid, out var homeSchedule) &&
                        TryReadMatchSchedule(away, out var awayUid, out var awaySchedule))
                    {
                        state.Decision = MatchScheduleRules.Evaluate(homeUid, awayUid,
                            keyRead ? GameMatchDateDecoder.DateCode(key) : null, homeSchedule, awaySchedule);
                        if (state.Decision == MatchScheduleDecision.Exclude) DiscardScheduleExcludedCapture(match);
                    }
                }
                excluded = state.Decision == MatchScheduleDecision.Exclude;
            }
            return state;
        }
        catch { return null; }
    }

    private bool TryReadMatchSchedule(nint team, out uint uid, out MatchScheduleIdentity result)
    {
        uid = 0; result = default;
        if (!_memoryReader.TryReadPointer(team + Offsets.Team.DbTeam, out var db) || db == 0 ||
            !_memoryReader.TryReadUInt32(db + Offsets.DbTeam.Uid, out uid) || uid == 0 ||
            !_memoryReader.TryReadPointer(db + Offsets.DbTeam.Schedule, out var schedule) || schedule == 0) return false;
        var entry = schedule + Offsets.Schedule.CurrentMatch;
        if (!_memoryReader.TryReadPointer(entry + Offsets.ScheduleMatch.Team, out var own) || own == 0 ||
            !_memoryReader.TryReadUInt32(own + Offsets.DbTeam.Uid, out var ownUid) || ownUid == 0 ||
            !_memoryReader.TryReadPointer(entry + Offsets.ScheduleMatch.Opponent, out var opponent) || opponent == 0 ||
            !_memoryReader.TryReadUInt32(opponent + Offsets.DbTeam.Uid, out var opponentUid) || opponentUid == 0) return false;
        uint? date = _memoryReader.TryReadUInt32(entry + Offsets.ScheduleMatch.Date, out var raw)
            ? GameMatchDateDecoder.ScheduleDateCode(raw) : null;
        result = new(ownUid, opponentUid, date);
        return true;
    }

    private void DiscardScheduleExcludedCapture(nint match)
    {
        // A provisional stream can exist if the earliest reads were unavailable.
        if (_mode0Instances.TryGetValue(match, out var mode0) && mode0.Session is not null)
            CloseMode0Stream(mode0, false, "schedule_mismatch");
        if (_mode1MatchInstances.TryGetValue(match, out var mode1) && Monitor.TryEnter(mode1.Gate))
        {
            try { if (mode1.Session is not null) CloseMode1MatchStream(mode1, "schedule_mismatch"); }
            finally { Monitor.Exit(mode1.Gate); }
        }
        if (_activeSession is { } live && (live.Animated == match || live.Simulation == match)) live.Invalidated = true;
    }

    private void ObserveScheduleFilterReturn(nint match, ScheduleFilterState? state)
    {
        if (state is null) return;
        try
        {
            VirtualMemory.InvalidateActiveReadScopes();
            using var memory = VirtualMemory.BeginReadScope();
            if (_memoryReader.TryReadInt32(match + Offsets.GameMatch.Tick, out var tick)) lock (state) state.LastTick = tick;
        }
        catch { /* Never affect native execution. */ }
    }

    private sealed class ScheduleFilterState
    {
        public nint Home, Away;
        public ulong? Key;
        public int LastTick;
        public MatchScheduleDecision Decision;
        public long NextAttempt;
    }

    private enum MatchScheduleDecision { Unknown, Allow, Exclude }
    private readonly record struct MatchScheduleIdentity(uint TeamUid, uint OpponentUid, uint? Date);

    private static class MatchScheduleRules
    {
        public static MatchScheduleDecision Evaluate(uint homeUid, uint awayUid, uint? matchDate,
            MatchScheduleIdentity home, MatchScheduleIdentity away)
        {
            if (homeUid == 0 || awayUid == 0 || home.TeamUid != homeUid || away.TeamUid != awayUid ||
                home.OpponentUid == 0 || away.OpponentUid == 0) return MatchScheduleDecision.Unknown;
            if (home.OpponentUid != awayUid || away.OpponentUid != homeUid) return MatchScheduleDecision.Exclude;
            if (matchDate is null || home.Date is null || away.Date is null) return MatchScheduleDecision.Unknown;
            return matchDate == home.Date && matchDate == away.Date ? MatchScheduleDecision.Allow : MatchScheduleDecision.Exclude;
        }
    }
}
