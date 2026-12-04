using FMMatchLens.Plugin.Diagnostics;
using FMMatchLens.Plugin.Domain;

namespace FMMatchLens.Plugin.Memory;

// One identity generation only. Cached values are immutable snapshots; motion
// is refreshed separately, so queued/archive frames can never be mutated.
internal sealed class BackgroundMatchFrameSampler
{
    public const int IntervalTicks = 40;
    private readonly PlayerTickData[] _players = new PlayerTickData[RawRealtimeTickFrame.MaxPlayers];
    private readonly nint[] _addresses = new nint[RawRealtimeTickFrame.MaxPlayers];
    private int _lastSampleTick = -1;
    public long SlowSamples { get; private set; }
    public long Frames { get; private set; }

    public bool ShouldSample(int tick, bool fullPrecision, bool finished) =>
        fullPrecision || finished || _lastSampleTick < 0 || tick < _lastSampleTick ||
        (long)tick - _lastSampleTick >= IntervalTicks;

    public bool TryGetPlayer(int slot, nint address, out PlayerTickData player)
    {
        player = default;
        if ((uint)slot >= _addresses.Length || address == 0 || _addresses[slot] != address) return false;
        player = _players[slot];
        return true;
    }

    public void RememberPlayer(nint address, in PlayerTickData player)
    {
        if ((uint)player.Slot >= _addresses.Length) return;
        _addresses[player.Slot] = address;
        _players[player.Slot] = player;
    }

    public void CompleteFrame(RawRealtimeTickFrame frame, ReadOnlySpan<nint> addresses, bool sampled)
    {
        if (PluginLogger.IsDebugEnabled) Frames++;
        if (!sampled) return;
        if (frame.Tick < _lastSampleTick) Array.Clear(_addresses, 0, _addresses.Length);
        _lastSampleTick = frame.Tick;
        if (PluginLogger.IsDebugEnabled) SlowSamples++;
        for (var i = 0; i < frame.PlayerCount; i++) RememberPlayer(addresses[i], frame.Players[i]);
    }
}
