using FMMatchLens.Plugin.Domain;

namespace FMMatchLens.Plugin.Queries;

// The timeline is the only writer. It publishes a head *after* populating its
// new slots. Readers never traverse beyond their head, even during a tail rewrite.
internal sealed class AppendIndex<T>
{
    private const int Size = 256;
    private T[][] _blocks = Array.Empty<T[]>();
    public int Count { get; private set; }

    public void Add(T item)
    {
        if (Count % Size == 0)
        {
            var blocks = _blocks;
            Array.Resize(ref blocks, blocks.Length + 1);
            blocks[^1] = new T[Size];
            Volatile.Write(ref _blocks, blocks);
        }
        _blocks[Count / Size][Count % Size] = item;
        Count++;
    }

    public T this[int index] => Volatile.Read(ref _blocks)[index / Size][index % Size];
}

internal readonly record struct FrameChange(RealtimeTickFrame Frame, bool ReplaceTail, LiveVersion Version,
    int MissingTicksBefore, long CapturedTimestamp);
internal readonly record struct EventChange(MomentumEventUpdate Update, NativeMomentumEventData? Previous, int ObservedTick);
internal sealed class SessionIndex
{
    private readonly Dictionary<int, NativeMomentumEventData> _previous = new();
    public string Id { get; } = Guid.NewGuid().ToString("N");
    public AppendIndex<FrameChange> Frames { get; } = new();
    public AppendIndex<EventChange> Events { get; } = new();

    public void AddEvent(MomentumEventUpdate update, int tick)
    {
        var id = update.Event.SequenceIndex;
        Events.Add(new(update, _previous.TryGetValue(id, out var prior) ? prior : null, tick));
        _previous[id] = update.Event;
    }
}

internal readonly record struct LiveVersion(string? SessionId, string? MatchId, string State,
    long Revision, int FrameRevision, long MetadataRevision, long TacticsRevision, int EventSequence,
    int FrameCount, long MissingTicks, bool PomSettled, long LifecycleSequence);

internal sealed record ReadHead(LiveVersion Version, SessionIndex? Session,
    RealtimeTickFrame? Frame, RealtimeMatchMetadata? Metadata)
{
    public static readonly ReadHead Waiting = new(new(null, null, "waiting", 0, 0, 0, 0, 0, 0, 0, false, 0),
        null, null, null);
}

internal sealed class LiveReadStore
{
    private ReadHead _head = ReadHead.Waiting;
    private readonly Queue<LiveVersion> _lifecycle = new();
    public ReadHead Current => Volatile.Read(ref _head);

    internal void Begin(string matchId)
    {
        var session = new SessionIndex();
        var version = ReadHead.Waiting.Version with
        {
            SessionId = session.Id, MatchId = matchId, State = "live", Revision = 1,
            LifecycleSequence = Current.Version.LifecycleSequence + 1
        };
        PublishTransition(new(version, session, null, null));
    }

    internal void Commit(RealtimeTickFrame frame, RealtimeMatchMetadata metadata, bool replacement,
        IReadOnlyList<MomentumEventUpdate> updates, long capturedTimestamp, int count, long missing, bool pomSettled)
    {
        var old = Current;
        var session = old.Session!;
        foreach (var update in updates) session.AddEvent(update, frame.Tick);
        var v = old.Version;
        var next = v with
        {
            Revision = v.Revision + 1, FrameRevision = v.FrameRevision + 1, FrameCount = count,
            MetadataRevision = v.MetadataRevision + (ReferenceEquals(old.Metadata, metadata) ? 0 : 1),
            TacticsRevision = v.TacticsRevision + (ReferenceEquals(old.Frame?.Tactics, frame.Tactics) ? 0 : 1),
            EventSequence = session.Events.Count, MissingTicks = missing, PomSettled = pomSettled
        };
        var gap = replacement ? session.Frames[v.FrameRevision - 1].MissingTicksBefore : (int)(missing - v.MissingTicks);
        session.Frames.Add(new(frame, replacement, next, gap, capturedTimestamp));
        Volatile.Write(ref _head, new(next, session, frame, metadata));
    }

    internal void Metadata(RealtimeMatchMetadata metadata)
    {
        var old = Current;
        var v = old.Version;
        var next = v with { Revision = v.Revision + 1, MetadataRevision = v.MetadataRevision + 1 };
        Volatile.Write(ref _head, old with { Version = next, Metadata = metadata });
    }

    internal void Finish(string state)
    {
        var old = Current;
        var v = old.Version;
        var next = v with
        {
            State = state, Revision = v.Revision + 1, LifecycleSequence = v.LifecycleSequence + 1,
            PomSettled = state == "ended" || v.PomSettled
        };
        PublishTransition(old with { Version = next });
    }

    // Keep lightweight transitions even when an entire match passes between
    // dispatcher polls. No previous session or frame is rooted by this queue.
    private void PublishTransition(ReadHead head)
    {
        lock (_lifecycle)
        {
            if (_lifecycle.Count == 64) _lifecycle.Dequeue();
            _lifecycle.Enqueue(head.Version);
            Volatile.Write(ref _head, head);
        }
    }

    public LiveVersion[] Transitions(long after, long through)
    {
        lock (_lifecycle)
            return _lifecycle.Where(v => v.LifecycleSequence > after && v.LifecycleSequence <= through).ToArray();
    }
}
