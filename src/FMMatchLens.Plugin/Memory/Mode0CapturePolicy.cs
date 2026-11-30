namespace FMMatchLens.Plugin.Memory;

// Pure evidence policy, independent of native pointers, timers and archive I/O.
internal sealed class Mode0CapturePolicy
{
    private int _live;
    public bool IsLive => Volatile.Read(ref _live) != 0;
    public void MarkLive() => Interlocked.Exchange(ref _live, 1);
    public int FirstTick { get; private set; } = -1;
    public int LastTick { get; private set; } = -1;
    public long FirstSeen { get; private set; }
    public long LastAdvance { get; private set; }
    public bool HasGaps { get; private set; }
    public bool MixedModes { get; private set; }
    public bool Finished { get; private set; }

    public void Observe(uint mode, int tick, bool finished, long timestamp)
    {
        MixedModes |= mode != 0;
        if (FirstTick < 0) { FirstTick = tick; FirstSeen = timestamp; LastAdvance = timestamp; }
        if (LastTick >= 0 && tick > LastTick + 1) HasGaps = true;
        if (tick > LastTick) { LastTick = tick; LastAdvance = timestamp; }
        Finished |= finished;
    }

    public bool IsHumanWarmup(bool humanOrUnknown, long now, long frequency) =>
        humanOrUnknown && FirstTick <= 1 && LastTick is >= 704 and <= 736 &&
        now - LastAdvance >= frequency * 10;

    public string CompletionReason(bool humanOrUnknown, long frequency)
    {
        if (IsLive) return "live_related";
        if (MixedModes) return "mixed_modes";
        if (FirstTick is < 0 or > 1) return "missing_start";
        if (HasGaps) return "tick_gaps";
        if (!Finished) return "no_finished_flag";
        // A human match can remain pending for minutes at tick 720. Do not use
        // silence as evidence for background. Only fast, fully observed human
        // matches can finish as background without an observed live pair.
        var elapsed = Math.Max(1, LastAdvance - FirstSeen) / (double)frequency;
        if (humanOrUnknown && (LastTick - FirstTick) / elapsed <= 240) return "human_realtime_or_ambiguous";
        return "background";
    }

    // Coarse labels from the layout reference; not a complete recovered enum.
    // Always archive the raw byte. These labels do not decide capture eligibility.
    public static string TeamTypeLabel(byte? value) => value switch
    {
        null => "unknown", 0 => "first_team", 3 => "reserves", >= 10 => "youth", _ => "other"
    };
}
