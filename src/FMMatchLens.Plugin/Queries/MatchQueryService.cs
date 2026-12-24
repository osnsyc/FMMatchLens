using FMMatchLens.Contracts;
using FMMatchLens.Plugin.Domain;
using Side = FMMatchLens.Contracts.TeamSide;

namespace FMMatchLens.Plugin.Queries;

// Shared by in-process consumers and v1 transport adapters. No game reads,
// timers, serialization or consumer callbacks belong in this layer.
internal sealed partial class MatchQueryService
{
    private readonly object _gate = new();
    private LiveReadStore? _store;
    private volatile LensAvailability _availability;
    private volatile MatchView _latest = new(ReadHead.Waiting, LensAvailability.Unavailable);

    public MatchQueryService(LiveReadStore store, LensAvailability availability, Func<long>? clock = null)
    {
        _clock = clock ?? (() => Environment.TickCount64);
        _store = store;
        _availability = availability;
    }

    public MatchView Current
    {
        get
        {
            var view = _latest;
            if (ReferenceEquals(view.Head, Volatile.Read(ref _store)?.Current ?? ReadHead.Waiting)
                && view.Status.Availability == _availability) return view;
            lock (_gate)
            {
                var head = _store?.Current ?? ReadHead.Waiting;
                if (!ReferenceEquals(head, _latest.Head) || _latest.Status.Availability != _availability)
                {
                    if (!ReferenceEquals(head.Session, _latest.Head.Session)) _leases.Clear();
                    _latest = new MatchView(head, _availability, _latest);
                }
                return _latest;
            }
        }
    }

    public LiveVersion[] Transitions(long after, long through) =>
        Volatile.Read(ref _store)?.Transitions(after, through) ?? Array.Empty<LiveVersion>();

    public void SetAvailability(LensAvailability value)
    {
        lock (_gate) if (_store is not null) _availability = value;
    }

    public void Close()
    {
        lock (_gate)
        {
            _leases.Clear();
            Volatile.Write(ref _store, null);
            _availability = LensAvailability.Unavailable;
            _latest = new(ReadHead.Waiting, _availability);
        }
    }
}

internal sealed partial class MatchView
{
    private readonly Lazy<MotionSnapshot>? _motion;
    public ReadHead Head { get; }
    public LensStatus Status { get; }
    public SummarySnapshot? Summary { get; }
    public MotionSnapshot? Motion => _motion?.Value;

    public MatchView(ReadHead head, LensAvailability availability, MatchView? previous = null)
    {
        Head = head;
        Status = ToStatus(head.Version, availability);
        _series = previous != null && ReferenceEquals(head.Session, previous.Head.Session)
            ? previous._series : new MomentumSeries();
        if (availability != LensAvailability.Ready) return;
        if (head.Metadata is { } metadata)
            _metadata = ReferenceEquals(metadata, previous?.Head.Metadata) && previous._metadata != null
                ? previous._metadata : new(() => ProjectMetadata(metadata));
        if (head.Frame is not { } frame) return;
        if (frame.Tactics is { } tactics)
            _tactics = ReferenceEquals(tactics, previous?.Head.Frame?.Tactics) && previous._tactics != null
                ? previous._tactics : new(() => ProjectTactics(tactics));
        _statistics = new(() => ProjectStatistics(frame, frame.Players));
        _ratings = new(() => ProjectRatings(frame, frame.Players));
        var stamp = Stamp(frame, Status);
        Summary = ProjectSummary(frame, stamp);
        _motion = new(() => ProjectMotion(frame, stamp, frame.Players));
    }

    public static LensStatus ToStatus(LiveVersion v, LensAvailability availability) =>
        new(availability, v.State switch
        {
            "live" => LensState.Live, "ended" => LensState.Ended,
            "interrupted" => LensState.Interrupted, _ => LensState.Waiting
        }, v.SessionId, v.MatchId, v.Revision, v.FrameRevision, v.MetadataRevision, v.TacticsRevision,
            v.EventSequence, v.FrameCount, v.MissingTicks, v.PomSettled);

    public static SnapshotSource Stamp(RealtimeTickFrame f, LensStatus status) =>
        new(status, f.Sequence, f.Tick, f.DisplayTick, f.Period,
            DateTimeOffset.FromUnixTimeMilliseconds(f.CapturedUnixMilliseconds))
        { MatchPeriod = f.MatchPeriod, ExecutedStage = f.ExecutedStage };

    public static SummarySnapshot ProjectSummary(RealtimeTickFrame f, SnapshotSource stamp) =>
        new(stamp, f.Home.Goals, f.Away.Goals, (Side?)f.PossessionTeam, f.BallHolderPlayerId);

    internal static uint? Uid(long id) => id is > 0 and <= uint.MaxValue ? (uint)id : null;
    private static float? Half(float x) => x > 0 && float.IsFinite(x) ? x : null;

    public static MotionSnapshot ProjectMotion(RealtimeTickFrame f, SnapshotSource stamp, IEnumerable<PlayerTickData> players) =>
        new(stamp, Half(f.HalfPitchWidth), Half(f.HalfPitchLength),
            f.BallPositionValid ? new(f.BallXCentimeters / 100f, f.BallYCentimeters / 100f, f.BallZCentimeters / 100f) : null,
            f.BallHolderPlayerId, players.Select(p => new MotionPlayerSnapshot(p.Slot, p.PlayerId, Uid(p.PlayerId),
                (Side)p.Team, p.IsOnPitch, p.IsBallHolder,
                p.PositionValid && float.IsFinite(p.X) && float.IsFinite(p.Y) ? new(p.X, p.Y) : null,
                p.MovementValid && p.AngleDegrees is <= 360 ? new(p.SpeedCentimetersPerSecond / 100f, p.AngleDegrees.Value) : null)));
}
