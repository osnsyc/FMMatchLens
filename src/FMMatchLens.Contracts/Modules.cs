namespace FMMatchLens.Contracts;

/// <summary>Null UIDs selects all, an empty list selects none. Team and UID filters intersect.</summary>
public sealed class PlayerSelection
{
    public TeamSide? Team { get; init; }
    public IReadOnlyList<uint>? PlayerUids { get; init; }
}

public sealed class SnapshotRequest
{
    public LensCapabilities Modules { get; init; } = LensCapabilities.Summary;
    public PlayerSelection? Selection { get; init; }
}

public sealed class SnapshotSubscriptionOptions : SubscriptionOptions
{
    public double MaxRateHz { get; init; } = 4;
}

public interface ISnapshotReader
{
    Task<LensSnapshot> ReadSnapshotAsync(SnapshotRequest request, CancellationToken cancellationToken = default);
    ILensSubscription SubscribeSnapshot(SnapshotRequest request, Action<LensSnapshot> callback,
        SnapshotSubscriptionOptions? options = null);
    ILensSubscription SubscribeEvents(Action<MatchEventNotification> callback, EventSubscriptionOptions? options = null);
}

/// <summary>Only requested and available payloads are populated. Every included module belongs to Status.</summary>
public sealed record LensSnapshot(LensStatus Status, SnapshotSource? Source, LensCapabilities Requested,
    SummarySnapshot? Summary, MotionSnapshot? Motion, StatisticsSnapshot? Statistics, MetadataSnapshot? Metadata,
    TacticsSnapshot? Tactics, RatingsSnapshot? Ratings, MomentumSnapshot? Momentum);

public sealed record PlayerStatisticsSnapshot(int Slot, long PlayerId, uint? Uid, TeamSide Team, PlayerMatchStatistics Statistics);
public sealed record StatisticsSnapshot(TeamMatchStatistics Home, TeamMatchStatistics Away,
    IReadOnlyList<PlayerStatisticsSnapshot> Players);

public sealed record AssetReference(string Entity, uint Uid, bool Available);
public sealed record MetadataTeamSnapshot(TeamSide Side, uint? Uid, string Name, TeamMetadataSnapshot Details);
public sealed record MetadataPlayerSnapshot(int Slot, long PlayerId, uint? Uid, TeamSide Team, string DisplayName,
    int? ShirtNumber, PlayerMetadataSnapshot Details);
public sealed record MetadataSnapshot(MatchMetadataSnapshot Match, MetadataTeamSnapshot Home, MetadataTeamSnapshot Away,
    IReadOnlyList<MetadataPlayerSnapshot> Players);

public readonly record struct MomentumPoint(float Value, int TimeTicks, int HomeWeight, int AwayWeight);
public sealed record MomentumSnapshot(IReadOnlyList<MomentumPoint> Momentum, IReadOnlyList<MomentumPoint> RollingMomentum);

public sealed class EventFilter
{
    public PlayerSelection? Selection { get; init; }
    public IReadOnlyList<int>? EventTypes { get; init; }
}

public sealed class EventSubscriptionOptions
{
    public EventFilter? Filter { get; init; }
    public CallbackThread Thread { get; init; }
    public int Capacity { get; init; } = 64;
}

public enum EventNotificationKind { Upsert, RemovedFromScope }
public sealed record MatchEventNotification(string SessionId, long Sequence, int SequenceIndex, int Revision,
    EventNotificationKind Kind, MatchEvent? Event, int ObservedTick);
public sealed record MatchEvent(int Tick, int CompletionTick, TeamSide Team, int PlayerSlot, long? PlayerId,
    int ReceiverPlayerSlot, long? ReceiverPlayerId, int EventType, int Flags, Position3? Position,
    EventTrajectorySnapshot? Trajectory);
