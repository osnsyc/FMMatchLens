using FMMatchLens.Plugin.Diagnostics;

namespace FMMatchLens.Plugin.Memory;

// Mutated only by the owning native caller. No native pointers or clock reads.
internal sealed class Mode1MatchStageCoverage
{
    private readonly bool _diagnosticsEnabled = PluginLogger.IsDebugEnabled;

    public long[] StageCalls { get; } = PluginLogger.IsDebugEnabled ? new long[4] : Array.Empty<long>();
    public long[] StageNativeTicks { get; } = PluginLogger.IsDebugEnabled ? new long[4] : Array.Empty<long>();
    public long[] StageManagedTicks { get; } = PluginLogger.IsDebugEnabled ? new long[4] : Array.Empty<long>();
    public long[] ReturnStageCounts { get; } = PluginLogger.IsDebugEnabled ? new long[256] : Array.Empty<long>();
    public Mode1MatchStageCoverage()
    {
        StageCalls = _diagnosticsEnabled ? new long[4] : Array.Empty<long>();
        StageNativeTicks = _diagnosticsEnabled ? new long[4] : Array.Empty<long>();
        StageManagedTicks = _diagnosticsEnabled ? new long[4] : Array.Empty<long>();
        ReturnStageCounts = _diagnosticsEnabled ? new long[256] : Array.Empty<long>();
    }

    public long NonAdvancingCalls, MultiTickCalls, Rewinds, NestedCalls, ReadFailures, CaptureFailures;
    public long MissingTicks, DuplicateObservations, FinalRefreshes, Frames, EntryObservations;
    public long GapCount { get; private set; }
    public int FirstTick { get; private set; } = -1;
    public int LastTick { get; private set; } = -1;
    public bool Finished { get; set; }
    public bool Complete => Frames > 0 && FirstTick <= 1 && MissingTicks == 0 && Rewinds == 0 &&
        ReadFailures == 0 && CaptureFailures == 0 && Finished;

    public void ObserveStage(int stage, int before, int after, long nativeTicks, byte result)
    {
        if (!_diagnosticsEnabled) return;
        StageCalls[stage - 1]++;
        StageNativeTicks[stage - 1] += nativeTicks;
        ReturnStageCounts[result]++;
        if (after == before) NonAdvancingCalls++;
        else if (after < before) Rewinds++;
        else if ((long)after - before > 1) MultiTickCalls++;
    }

    public bool WantsFrame(int tick, bool finalRefresh)
    {
        if (tick < 0) return false;
        if (LastTick < 0 || tick > LastTick) return true;
        if (_diagnosticsEnabled)
        {
            if (tick < LastTick) Rewinds++;
            else DuplicateObservations++;
        }
        return tick == LastTick && finalRefresh;
    }

    public void Accepted(int tick, bool finished)
    {
        Finished |= finished;
        if (!_diagnosticsEnabled)
        {
            LastTick = tick;
            return;
        }
        if (tick == LastTick) FinalRefreshes++;
        else
        {
            var missingStart = FirstTick < 0 ? 1 : LastTick + 1;
            if (tick > missingStart)
            {
                MissingTicks += (long)tick - missingStart;
                GapCount++;
            }
            if (FirstTick < 0) FirstTick = tick;
            Frames++;
            LastTick = tick;
        }
    }
}
