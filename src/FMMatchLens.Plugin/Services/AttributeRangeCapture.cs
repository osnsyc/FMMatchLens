using System.Collections.Concurrent;

namespace FMMatchLens.Plugin.Services;

internal static partial class AttributeRangeCapture
{
    private static readonly ConcurrentQueue<Capture> LivePending = new();
    private static readonly ConcurrentQueue<Capture> Pending = new();

    internal static bool TryEnqueue(IReadOnlyDictionary<uint, int>? personIndices,
        Action<Dictionary<uint, PlayerScouting>?> complete, bool prioritize)
    {
        if (!_bindingsUnavailable && personIndices is { Count: > 0 })
        {
            (prioritize ? LivePending : Pending).Enqueue(new Capture(personIndices.ToArray(), complete));
            return true;
        }
        return false;
    }

    internal static void Pump() => PumpBindings();

    internal static void Stop()
    {
        Finish();
        while (LivePending.TryDequeue(out var liveCapture))
            liveCapture.Complete(null);
        while (Pending.TryDequeue(out var capture))
            capture.Complete(null);
        _gameBindings = null;
        _bindingsUnavailable = false;
    }

    private sealed class Capture(KeyValuePair<uint, int>[] personIndices,
        Action<Dictionary<uint, PlayerScouting>?> complete)
    {
        public KeyValuePair<uint, int>[] PersonIndices { get; } = personIndices;
        public long QueuedAt { get; } = Environment.TickCount64;
        public Action<Dictionary<uint, PlayerScouting>?> Complete { get; } = complete;
        public Dictionary<uint, PlayerScouting> Players { get; } = new();
    }
}
