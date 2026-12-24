using System.Text.Json.Serialization;

namespace FMMatchLens.Contracts;

[Flags]
public enum LensCapabilities : ulong
{
    None = 0, Summary = 1, Motion = 2, Statistics = 4, Metadata = 8,
    Tactics = 16, Ratings = 32, Momentum = 64, Events = 128, History = 256, EventReplay = 512, Archives = 1024
}

public enum LensState { Waiting, Live, Ended, Interrupted }
public enum LensAvailability { Unavailable, Pending, Ready }
public enum TeamSide { Home, Away }
public enum CallbackThread { UnityUpdate, Background }

/// <summary>Watermarks are inclusive and valid only within their session. FrameCount counts distinct ticks.</summary>
public sealed record LensStatus(LensAvailability Availability, LensState State, string? SessionId, string? MatchId,
    long Revision, long FrameRevision, long MetadataRevision, long TacticsRevision, long EventSequence,
    int FrameCount, long MissingTicks, bool PomSettled);

public class SubscriptionOptions
{
    public bool EmitInitial { get; init; } = true;
    public CallbackThread Thread { get; init; }
    public int Capacity { get; init; } = 64;
}

public sealed class SummarySubscriptionOptions : SubscriptionOptions
{
    public double MaxRateHz { get; init; } = 4;
}

public sealed record SubscriptionDiagnostics(int Pending, long Dropped, long Coalesced, long CallbackErrors,
    long LastSequence, string? LastSessionId, bool RequiresResync, string? DisabledReason);

/// <summary>Position in metres from pitch centre. X is lateral, Y longitudinal and Z height.</summary>
public readonly record struct Position3(float X, float Y, float Z = 0);
public sealed record PlayerMovementSnapshot(float SpeedMetersPerSecond, ushort AngleDegrees);

/// <summary>CaptureSequence can skip or reorder. AssembledAtUtc is when the managed frame was built.</summary>
/// <remarks>Period is the legacy archive half index. It is zero on live frames and archives written as 2.18 or later.</remarks>
public sealed record SnapshotSource(LensStatus Status, long CaptureSequence, int Tick, int DisplayTick,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] int Period, DateTimeOffset AssembledAtUtc)
{
    /// <summary>Raw native SI.Match.MatchPeriod byte, or null when unavailable.</summary>
    public byte? MatchPeriod { get; init; }
    /// <summary>Advance branch directly observed for this tick, or null when unavailable.</summary>
    public byte? ExecutedStage { get; init; }
}
public interface ILensStateSnapshot { SnapshotSource Source { get; } }

public sealed record MotionPlayerSnapshot(int Slot, long PlayerId, uint? Uid, TeamSide Team,
    bool IsOnPitch, bool IsBallHolder, Position3? Position, PlayerMovementSnapshot? Movement);
public sealed class MotionSnapshot : ILensStateSnapshot
{
    public SnapshotSource Source { get; }
    public float? HalfPitchWidth { get; }
    public float? HalfPitchLength { get; }
    public Position3? BallPosition { get; }
    public long? BallHolderPlayerId { get; }
    public IReadOnlyList<MotionPlayerSnapshot> Players { get; }
    public MotionSnapshot(SnapshotSource source, float? halfPitchWidth, float? halfPitchLength,
        Position3? ballPosition, long? ballHolderPlayerId, IEnumerable<MotionPlayerSnapshot> players)
    {
        Source = source; HalfPitchWidth = halfPitchWidth; HalfPitchLength = halfPitchLength;
        BallPosition = ballPosition; BallHolderPlayerId = ballHolderPlayerId;
        Players = Array.AsReadOnly(players.ToArray());
    }
}
public sealed record SummarySnapshot(SnapshotSource Source, int HomeGoals, int AwayGoals,
    TeamSide? PossessionTeam, long? BallHolderPlayerId) : ILensStateSnapshot;
