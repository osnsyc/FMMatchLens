namespace FMMatchLens.Contracts;

public sealed record RatingsSnapshot(RatingModel? Model, IReadOnlyList<PlayerRating> Players);
public sealed record PlayerRating(int Slot, long PlayerId, uint? Uid, TeamSide Team, float Rating, RatingInputs? Inputs);

public sealed record RatingModel
{
    public uint RatingBaseCondition { get; init; }
    public byte MatchPhase { get; init; }
    public byte EventRewardBranch { get; init; }
    public int ActiveBaseline { get; init; }
    public float HomeBackgroundInput { get; init; }
    public float AwayBackgroundInput { get; init; }
}

public sealed record RatingInputs
{
    public RatingCounters Stats { get; init; } = new();
    public int InternalW25 { get; init; }
    public int InternalW24 { get; init; }
    public sbyte SpecialW2C { get; init; }
    public sbyte SpecialW2D { get; init; }
    public sbyte SpecialW2E { get; init; }
    public byte SpecialW2F { get; init; }
    public byte SpecialW30 { get; init; }
    public byte SpecialW31 { get; init; }
    public int RawInternalRating { get; init; }
    public ulong InPossessionRoleDuty { get; init; }
    public ulong OutOfPossessionRoleDuty { get; init; }
    public sbyte SpecialConditionA { get; init; }
    public sbyte SpecialConditionB { get; init; }
    public byte TeamAEventCounterCandidate { get; init; }
    public byte TeamBEventCounterCandidate { get; init; }
    public byte TeamAEventAdjustmentCandidate { get; init; }
    public byte TeamBEventAdjustmentCandidate { get; init; }
    public int TotalEligibleDuration { get; init; }
    public IReadOnlyList<IReadOnlyList<byte>> Events { get; init; } = Array.Empty<IReadOnlyList<byte>>();
}

public sealed record RatingCounters
{
    public float ExpectedGoals { get; init; }
    public float OpenPlayXa { get; init; }
    public byte Goals { get; init; }
    public byte PenaltyAttempts { get; init; }
    public byte Penalties { get; init; }
    public byte OwnGoals { get; init; }
    public byte Shots { get; init; }
    public byte ShotsOnTarget { get; init; }
    public byte SavesHeld { get; init; }
    public byte SavesParried { get; init; }
    public byte SavesTipped { get; init; }
    public byte DefensiveBlocksCandidate { get; init; }
    public byte PenaltiesFaced { get; init; }
    public byte PenaltiesSaved { get; init; }
    public byte Assists { get; init; }
    public byte ChancesCreated { get; init; }
    public byte Dribbles { get; init; }
    public byte Fouls { get; init; }
    public byte Fouled { get; init; }
    public byte YellowCards { get; init; }
    public byte RedCards { get; init; }
    public byte OpenPlayKeyPasses { get; init; }
    public byte TacklesAttempted { get; init; }
    public byte TacklesWon { get; init; }
    public byte AerialsAttempted { get; init; }
    public byte AerialsWon { get; init; }
    public byte Interceptions { get; init; }
    public byte GoalMistakes { get; init; }
    public byte TeamGoalsWhileOnPitchCandidate { get; init; }
    public byte TeamConcededWhileOnPitchCandidate { get; init; }
    public byte PossessionWonCandidate { get; init; }
    public byte Clearances { get; init; }
    public byte HighCrossesAttempted { get; init; }
    public byte LowCrossesAttempted { get; init; }
    public byte HighCrossesCompleted { get; init; }
    public byte LowCrossesCompleted { get; init; }
    public byte GoalsConceded { get; init; }
    public byte Offsides { get; init; }
    public byte HeadersLost { get; init; }
    public byte PossessionLost { get; init; }
    public byte PressesAttempted { get; init; }
    public byte PressesWon { get; init; }
    public short ShortPassesAttemptedCandidate { get; init; }
    public short LongPassesAttemptedCandidate { get; init; }
    public short ShortPassesCompletedCandidate { get; init; }
    public short LongPassesCompletedCandidate { get; init; }
    public byte ShotsOutsideBox { get; init; }
    public byte Sprints { get; init; }
}
