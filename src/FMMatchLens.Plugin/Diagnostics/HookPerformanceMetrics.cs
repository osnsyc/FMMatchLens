using System.Diagnostics;

namespace FMMatchLens.Plugin.Diagnostics;

internal struct HookPerformanceSample
{
    public bool Active, Finished;
    public long Generation, Entry, Exit, AllocationStart, AllocatedBytes;
    public long GateWaitTicks, NativeTicks, IdentityTicks, MetadataTicks, FrameTicks, AppendTicks;
    public long PlayersTicks, EventsTicks, RatingTicks, TacticsTicks;
}

internal sealed class HookPerformanceMetrics
{
    private long _calls, _lastExit, _gapTicks, _overlaps, _allocated;
    private long _hookTicks, _hookMax, _gateTicks, _nativeTicks, _identityTicks, _metadataTicks, _frameTicks, _appendTicks;
    private long _playersTicks, _eventsTicks, _ratingTicks, _tacticsTicks;

    public void Observe(in HookPerformanceSample sample)
    {
        if (_calls != 0)
        {
            if (sample.Entry >= _lastExit) _gapTicks += sample.Entry - _lastExit;
            else _overlaps++;
        }
        _calls++;
        _lastExit = Math.Max(_lastExit, sample.Exit);
        var duration = Math.Max(0, sample.Exit - sample.Entry);
        _hookTicks += duration;
        _hookMax = Math.Max(_hookMax, duration);
        _allocated += sample.AllocatedBytes;
        _gateTicks += sample.GateWaitTicks;
        _nativeTicks += sample.NativeTicks;
        _identityTicks += sample.IdentityTicks;
        _metadataTicks += sample.MetadataTicks;
        _frameTicks += sample.FrameTicks;
        _appendTicks += sample.AppendTicks;
        _playersTicks += sample.PlayersTicks;
        _eventsTicks += sample.EventsTicks;
        _ratingTicks += sample.RatingTicks;
        _tacticsTicks += sample.TacticsTicks;
    }

    public HookPerformanceSnapshot Snapshot()
    {
        var scale = 1000d / Stopwatch.Frequency;
        return new(_calls, _hookTicks * scale, _hookMax * scale, _gateTicks * scale, _nativeTicks * scale,
            _identityTicks * scale, _metadataTicks * scale, _frameTicks * scale, _appendTicks * scale,
            _playersTicks * scale, _eventsTicks * scale, _ratingTicks * scale, _tacticsTicks * scale,
            _gapTicks * scale, _overlaps, _allocated,
            Math.Max(0, _hookTicks - _gateTicks - _nativeTicks - _identityTicks - _metadataTicks - _frameTicks - _appendTicks) * scale);
    }
}

internal sealed record HookPerformanceSnapshot(long Calls, double HookTotalMs, double HookMaxMs,
    double GateWaitMs, double NativeMs, double IdentityDiagnosticsMs, double MetadataMs,
    double FrameReadMs, double AppendMs, double PlayersMs, double EventsMs, double RatingMs,
    double TacticsMs, double InterCallGapMs, long OverlappingCalls, long AllocatedBytes, double HookOtherMs)
{
    public double CaptureTotalMs => IdentityDiagnosticsMs + MetadataMs + FrameReadMs;
}
