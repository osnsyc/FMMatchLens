using FMMatchLens.Contracts;
using FMMatchLens.Plugin.Domain;
using Side = FMMatchLens.Contracts.TeamSide;

namespace FMMatchLens.Plugin.Queries;

internal sealed class FrozenSelection
{
    public static readonly FrozenSelection All = new(null);
    private readonly Side? _team;
    private readonly uint[]? _uids;
    public string Key { get; }
    public bool Unfiltered => _team == null && _uids == null;

    public FrozenSelection(PlayerSelection? selection)
    {
        _team = selection?.Team;
        if (_team is not null and not (Side.Home or Side.Away)) throw new ArgumentException("Invalid team.");
        if (selection?.PlayerUids?.Count > 128) throw new ArgumentOutOfRangeException(nameof(selection));
        _uids = selection?.PlayerUids?.Distinct().OrderBy(id => id).ToArray();
        if (_uids?.Contains(0u) == true) throw new ArgumentException("Player UIDs must be positive.");
        Key = $"{_team?.ToString() ?? "all"}:{(_uids is null ? "*" : string.Join(',', _uids))}";
    }

    public bool Matches(Side team, long id) => (_team == null || _team == team) &&
        (_uids == null || id is > 0 and <= uint.MaxValue && Array.BinarySearch(_uids, (uint)id) >= 0);
    public bool Player(PlayerTickData player) => Matches((Side)player.Team, player.PlayerId);
}

internal sealed class MomentumSeries
{
    private int _next;
    private readonly SortedDictionary<int, MomentumPoint> _series = new(), _rolling = new();
    private MomentumSnapshot? _result;

    public MomentumSnapshot Read(ReadHead head)
    {
        lock (_series)
        {
            int end = head.Version.FrameRevision;
            // A frozen older reader cannot rewind the live materialization.
            if (end < _next) return new MomentumSeries().Read(head);
            for (; _next < end; ++_next)
            {
                var frame = head.Session!.Frames[_next].Frame;
                Add(_series, frame.Momentum);
                Add(_rolling, frame.RollingMomentum);
            }
            return _result ??= new(Array.AsReadOnly(_series.Values.ToArray()), Array.AsReadOnly(_rolling.Values.ToArray()));
        }
    }

    private void Add(SortedDictionary<int, MomentumPoint> map, IReadOnlyList<MomentumTickData> delta)
    {
        if (delta.Count == 0) return;
        foreach (var p in delta) map[p.TimeTicks] = new(p.Value, p.TimeTicks, p.HomeWeight, p.AwayWeight);
        _result = null;
    }
}

internal sealed partial class MatchView
{
    public const LensCapabilities Modules = LensCapabilities.Motion | LensCapabilities.Summary | LensCapabilities.Statistics |
        LensCapabilities.Metadata | LensCapabilities.Ratings | LensCapabilities.Tactics | LensCapabilities.Momentum;
    private readonly Dictionary<(LensCapabilities, string), Lazy<LensSnapshot>> _snapshots = new();
    private readonly Queue<(LensCapabilities, string)> _order = new();
    private readonly Lazy<MetadataSnapshot>? _metadata;
    private readonly Lazy<TacticsSnapshot>? _tactics;
    private readonly Lazy<RatingsSnapshot>? _ratings;
    private readonly Lazy<StatisticsSnapshot>? _statistics;
    private readonly MomentumSeries _series;

    internal static StatisticsSnapshot ProjectStatistics(RealtimeTickFrame frame, IEnumerable<PlayerTickData> players) =>
        new(ProjectTeamMatchStatistics(frame.Home), ProjectTeamMatchStatistics(frame.Away),
            Freeze(players.Select(p => new PlayerStatisticsSnapshot(p.Slot, p.PlayerId, Uid(p.PlayerId),
                (Side)p.Team, ProjectPlayerMatchStatistics(p)))));

    public LensSnapshot Project(LensCapabilities modules, FrozenSelection players)
    {
        var key = (modules, players.Key);
        Lazy<LensSnapshot> entry;
        lock (_snapshots)
        {
            if (!_snapshots.TryGetValue(key, out entry!))
            {
                if (_order.Count == 32) _snapshots.Remove(_order.Dequeue());
                _order.Enqueue(key);
                entry = new(() => BuildSnapshot(modules, players));
                _snapshots.Add(key, entry);
            }
        }
        return entry.Value;
    }

    private LensSnapshot BuildSnapshot(LensCapabilities modules, FrozenSelection players)
    {
        bool Include(LensCapabilities m) => (modules & m) != 0;
        var motion = Include(LensCapabilities.Motion) ? Motion : null;
        var stats = Include(LensCapabilities.Statistics) ? _statistics?.Value : null;
        var ratings = Include(LensCapabilities.Ratings) ? _ratings?.Value : null;
        var metadata = Include(LensCapabilities.Metadata) ? _metadata?.Value : null;
        if (!players.Unfiltered)
        {
            if (motion != null)
                motion = new(motion.Source, motion.HalfPitchWidth, motion.HalfPitchLength, motion.BallPosition,
                    motion.BallHolderPlayerId, motion.Players.Where(p => players.Matches(p.Team, p.PlayerId)));
            if (stats != null) stats = stats with { Players = Freeze(stats.Players.Where(p => players.Matches(p.Team, p.PlayerId))) };
            if (ratings != null) ratings = ratings with { Players = Freeze(ratings.Players.Where(p => players.Matches(p.Team, p.PlayerId))) };
            if (metadata != null) metadata = metadata with { Players = Freeze(metadata.Players.Where(p => players.Matches(p.Team, p.Uid ?? 0))) };
        }
        return new(Status, Summary?.Source, modules, Include(LensCapabilities.Summary) ? Summary : null,
            motion, stats, metadata, Include(LensCapabilities.Tactics) ? _tactics?.Value : null, ratings,
            Include(LensCapabilities.Momentum) && Summary != null ? _series.Read(Head) : null);
    }
}
