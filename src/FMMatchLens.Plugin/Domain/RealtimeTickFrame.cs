using System.Globalization;
using System.Text.Json.Serialization;

namespace FMMatchLens.Plugin.Domain;

/// <summary>
/// Pointer-free data captured for one animated (real-time) match tick.
/// These values are safe to retain and serialize after the native hook returns.
/// </summary>
internal sealed record RealtimeTickFrame(
    long Sequence,
    string MatchId,
    int Tick,
    int DisplayTick,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] int Period,
    long CapturedUnixMilliseconds,
    TeamSide? PossessionTeam,
    long? BallHolderPlayerId,
    int BallXCentimeters,
    int BallYCentimeters,
    int BallZCentimeters,
    // Derived compatibility fields for internal coordinate consumers; venue lives in metadata.
    [property: JsonIgnore] float HalfPitchWidth,
    [property: JsonIgnore] float HalfPitchLength,
    IReadOnlyList<NativeMomentumEventData> MomentumEvents,
    IReadOnlyList<MomentumTickData> Momentum,
    IReadOnlyList<MomentumTickData> RollingMomentum,
    TeamTickData Home,
    TeamTickData Away,
    IReadOnlyList<PlayerTickData> Players,
    IReadOnlyList<MomentumEventUpdate>? MomentumEventUpdates = null)
{
    [JsonIgnore] public bool BallPositionValid { get; init; }
    public byte? MatchPeriod { get; init; }
    public byte? ExecutedStage { get; init; }

    [JsonPropertyName("ratingModel")]
    public RatingResearchMatchData? RatingResearch { get; init; }

    public TacticalSnapshot? Tactics { get; init; }
    // Live-only capability marker; old archive metadata remains the legacy source.
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool LegacyFormation { get; init; }

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public long? TacticsUnchangedFrom { get; init; }

    public RealtimeTickFrame ToWireFrame(RealtimeTickFrame? previous = null)
    {
        var previousBySlot = previous?.Players.ToDictionary(player => player.Slot);
        var players = Players.Select(player =>
        {
            RatingResearchPlayerData? priorResearch = null;
            if (previousBySlot is not null && previousBySlot.TryGetValue(player.Slot, out var prior))
            {
                priorResearch = prior.RatingResearch;
            }
            var ratingInputs = player.RatingResearch is null
                ? null
                : RatingResearchPlayerWireData.From(player.RatingResearch, priorResearch);
            return player with { RatingInputs = ratingInputs };
        }).ToArray();
        // Periodic baselines also recover clients that joined between revisions
        // while their initial HTTP snapshot raced an incoming WebSocket frame.
        var frame = this with { Players = players, RatingResearch = RatingResearchForFrame };
        return previous is not null && previous.MatchId == MatchId && Tactics is not null && ReferenceEquals(previous.Tactics, Tactics) &&
            CapturedUnixMilliseconds / 5_000 == previous.CapturedUnixMilliseconds / 5_000
            ? frame with { Tactics = null, TacticsUnchangedFrom = Tactics.Revision }
            : frame;
    }

    [JsonIgnore]
    public RatingResearchMatchData? RatingResearchForFrame =>
        RatingResearch is { } rating && MatchPeriod is { } period && rating.MatchPhase != period
            ? rating with { MatchPhase = period }
            : RatingResearch;
}

internal sealed record RatingResearchMatchData(
    uint RatingBaseCondition,
    byte MatchPhase,
    byte EventRewardBranch,
    int ActiveBaseline,
    float HomeBackgroundInput,
    float AwayBackgroundInput);

internal sealed record RatingModelMetadata(
    int ActiveBaseline,
    float HomeBackgroundInput,
    float AwayBackgroundInput);

internal sealed record RatingResearchPlayerData(
    RatingStatsInputs Stats,
    int InternalW25,
    int InternalW24,
    sbyte SpecialW2C,
    sbyte SpecialW2D,
    sbyte SpecialW2E,
    byte SpecialW2F,
    byte SpecialW30,
    byte SpecialW31,
    int RawInternalRating,
    ulong InPossessionRoleDuty,
    ulong OutOfPossessionRoleDuty,
    sbyte SpecialConditionA,
    sbyte SpecialConditionB,
    byte TeamAEventCounterCandidate,
    byte TeamBEventCounterCandidate,
    byte TeamAEventAdjustmentCandidate,
    byte TeamBEventAdjustmentCandidate,
    int TotalEligibleDuration,
    IReadOnlyList<byte[]> RatingEventsRaw);

internal sealed record RatingResearchPlayerWireData(
    byte[] StatsPacked,
    int InternalW25,
    int InternalW24,
    sbyte SpecialW2C,
    sbyte SpecialW2D,
    sbyte SpecialW2E,
    byte SpecialW2F,
    byte SpecialW30,
    byte SpecialW31,
    int RawInternalRating,
    string InPossessionRoleDuty,
    string OutOfPossessionRoleDuty,
    sbyte SpecialConditionA,
    sbyte SpecialConditionB,
    byte TeamAEventCounterCandidate,
    byte TeamBEventCounterCandidate,
    byte TeamAEventAdjustmentCandidate,
    byte TeamBEventAdjustmentCandidate,
    int TotalEligibleDuration,
    int RatingEventsCommonLength,
    IReadOnlyList<byte[]> RatingEventsTail)
{
    internal static RatingResearchPlayerWireData From(
        RatingResearchPlayerData value,
        RatingResearchPlayerData? previous = null)
    {
        var common = CommonRawRecordLength(previous?.RatingEventsRaw, value.RatingEventsRaw);
        return new(
        PackStats(value.Stats), value.InternalW25, value.InternalW24,
        value.SpecialW2C, value.SpecialW2D, value.SpecialW2E,
        value.SpecialW2F, value.SpecialW30, value.SpecialW31,
        value.RawInternalRating,
        value.InPossessionRoleDuty.ToString(CultureInfo.InvariantCulture),
        value.OutOfPossessionRoleDuty.ToString(CultureInfo.InvariantCulture),
        value.SpecialConditionA, value.SpecialConditionB,
        value.TeamAEventCounterCandidate, value.TeamBEventCounterCandidate,
        value.TeamAEventAdjustmentCandidate, value.TeamBEventAdjustmentCandidate,
        value.TotalEligibleDuration, common, value.RatingEventsRaw.Skip(common).ToArray());
    }

    internal static byte[] PackStats(RatingStatsInputs value)
    {
        using var stream = new MemoryStream(36);
        using var writer = new BinaryWriter(stream);
        writer.Write(value.OpenPlayXa);
        writer.Write(value.PenaltyAttempts);
        writer.Write(value.DefensiveBlocksCandidate); writer.Write(value.PenaltiesFaced); writer.Write(value.PenaltiesSaved);
        writer.Write(value.ChancesCreated); writer.Write(value.YellowCards); writer.Write(value.RedCards);
        writer.Write(value.OpenPlayKeyPasses);
        writer.Write(value.GoalMistakes); writer.Write(value.TeamGoalsWhileOnPitchCandidate);
        writer.Write(value.TeamConcededWhileOnPitchCandidate); writer.Write(value.PossessionWonCandidate);
        writer.Write(value.HighCrossesAttempted); writer.Write(value.LowCrossesAttempted);
        writer.Write(value.HighCrossesCompleted); writer.Write(value.LowCrossesCompleted);
        writer.Write(value.GoalsConceded); writer.Write(value.Offsides); writer.Write(value.HeadersLost);
        writer.Write(value.PossessionLost); writer.Write(value.PressesAttempted); writer.Write(value.PressesWon);
        writer.Write(value.ShortPassesAttemptedCandidate); writer.Write(value.LongPassesAttemptedCandidate);
        writer.Write(value.ShortPassesCompletedCandidate); writer.Write(value.LongPassesCompletedCandidate);
        writer.Write(value.ShotsOutsideBox); writer.Write(value.Sprints);
        var packed = stream.ToArray();
        if (packed.Length != 36) throw new InvalidOperationException("Rating-only stats wire size changed unexpectedly.");
        return packed;
    }

    private static int CommonRawRecordLength(
        IReadOnlyList<byte[]>? previous,
        IReadOnlyList<byte[]> current)
    {
        if (previous is null) return 0;
        var limit = Math.Min(previous.Count, current.Count);
        var common = 0;
        while (common < limit && previous[common].AsSpan().SequenceEqual(current[common])) common++;
        return common;
    }
}

internal readonly record struct RatingStatsInputs(
    float ExpectedGoals,
    float OpenPlayXa,
    byte Goals,
    byte PenaltyAttempts,
    byte Penalties,
    byte OwnGoals,
    byte Shots,
    byte ShotsOnTarget,
    byte SavesHeld,
    byte SavesParried,
    byte SavesTipped,
    byte DefensiveBlocksCandidate,
    byte PenaltiesFaced,
    byte PenaltiesSaved,
    byte Assists,
    byte ChancesCreated,
    byte Dribbles,
    byte Fouls,
    byte Fouled,
    byte YellowCards,
    byte RedCards,
    byte OpenPlayKeyPasses,
    byte TacklesAttempted,
    byte TacklesWon,
    byte AerialsAttempted,
    byte AerialsWon,
    byte Interceptions,
    byte GoalMistakes,
    byte TeamGoalsWhileOnPitchCandidate,
    byte TeamConcededWhileOnPitchCandidate,
    byte PossessionWonCandidate,
    byte Clearances,
    byte HighCrossesAttempted,
    byte LowCrossesAttempted,
    byte HighCrossesCompleted,
    byte LowCrossesCompleted,
    byte GoalsConceded,
    byte Offsides,
    byte HeadersLost,
    byte PossessionLost,
    byte PressesAttempted,
    byte PressesWon,
    short ShortPassesAttemptedCandidate,
    short LongPassesAttemptedCandidate,
    short ShortPassesCompletedCandidate,
    short LongPassesCompletedCandidate,
    byte ShotsOutsideBox,
    byte Sprints);

internal enum MomentumEventUpdateKind
{
    Add,
    Update,
}

internal readonly record struct MomentumEventUpdate(
    long UpdateSequence,
    MomentumEventUpdateKind Operation,
    int SequenceIndex,
    int Revision,
    NativeMomentumEventData Event);

internal readonly record struct LogicalMomentumEvent(
    int SequenceIndex,
    int Revision,
    int FirstSeenFrameTick,
    int LastUpdatedFrameTick,
    NativeMomentumEventData Event);

internal readonly record struct NativeMomentumEventData(
    int EventIndex,
    int Tick,
    float LateralPosition,
    float LongitudinalPosition,
    IReadOnlyList<NativeMomentumTrajectoryPoint> TrajectoryPoints,
    TeamSide Team,
    int PlayerSlot,
    long PlayerId,
    int ReceiverPlayerSlot,
    long ReceiverPlayerId,
    int EventType,
    int Flags,
    int SequenceIndex,
    int CompletionTick)
{
    // TrajectoryPoints is the authoritative representation. Keeping endpoints as
    // computed JSON properties prevents live frames and archive v3 from disagreeing.
    public float? TrajectoryStartLateralPosition =>
        TrajectoryPoints is { Count: > 0 } points ? points[0].LateralPosition : null;

    public float? TrajectoryStartLongitudinalPosition =>
        TrajectoryPoints is { Count: > 0 } points ? points[0].LongitudinalPosition : null;

    public float? TrajectoryEndLateralPosition =>
        TrajectoryPoints is { Count: > 0 } points ? points[^1].LateralPosition : null;

    public float? TrajectoryEndLongitudinalPosition =>
        TrajectoryPoints is { Count: > 0 } points ? points[^1].LongitudinalPosition : null;
}

internal readonly record struct NativeMomentumTrajectoryPoint(
    float LateralPosition,
    float LongitudinalPosition);

internal readonly record struct MomentumTickData(
    float Value,
    int TimeTicks,
    int HomeWeight,
    int AwayWeight);

internal readonly record struct TeamTickData(
    int Goals,
    float Xg,
    int PossessionTime,
    int Shots,
    int ShotsOnTarget,
    int ShotsOffTarget,
    int BlockedShots,
    int ClearCutChances,
    int Passes,
    int PassesCompleted,
    int Crosses,
    int CrossesCompleted,
    int Aerials,
    int AerialsWon,
    int ProgressivePasses,
    int FinalThirdPasses,
    int TacklesAttempted,
    int TacklesWon,
    int Fouls,
    int Corners,
    int Offsides,
    int YellowCards,
    int RedCards,
    int FirstHalfShots,
    int SecondHalfShots,
    float OpenPlayXa = 0,
    int Clearances = 0,
    int AerialsLost = 0,
    int Interceptions = 0,
    int ShortPassesAttempted = 0,
    int ShortPassesCompleted = 0,
    int MediumPassesAttempted = 0,
    int MediumPassesCompleted = 0,
    int LongPassesAttempted = 0,
    int LongPassesCompleted = 0,
    int SwitchesAttempted = 0,
    int SwitchesCompleted = 0,
    int PressesAttempted = 0,
    int PressesWon = 0,
    int FlaggedClearances = 0,
    int PassesDefensiveThird = 0,
    int PassesMiddleThird = 0,
    int PassesCompletedDefensiveThird = 0,
    int PassesCompletedMiddleThird = 0,
    int PassesCompletedAttackingThird = 0,
    int LongShots = 0,
    int BlocksAllTypes = 0,
    int PenaltyAttempts = 0,
    int Penalties = 0,
    int HalfChances = 0,
    int HitWoodwork = 0,
    int OwnGoals = 0,
    int SavesHeld = 0,
    int SavesParried = 0,
    int SavesTipped = 0,
    int PenaltiesFaced = 0,
    int PenaltiesSavedByOpponent = 0,
    int DefensiveBlocks = 0,
    int FreeKicks = 0,
    int ThrowIns = 0,
    int DefensiveActionsZone0 = 0,
    int DefensiveActionsZone1 = 0,
    int DefensiveActionsZone2 = 0,
    int DefensiveActionsZone3 = 0,
    int DefensiveActionsZone4 = 0,
    int DefensiveActionsZone5 = 0,
    int PossessionWonZone0 = 0,
    int PossessionWonZone1 = 0,
    int PossessionWonZone2 = 0,
    int PossessionWonZone3 = 0,
    int PossessionWonZone4 = 0,
    int PossessionWonZone5 = 0,
    int PossessionLostZone0 = 0,
    int PossessionLostZone1 = 0,
    int PossessionLostZone2 = 0,
    int PossessionLostZone3 = 0,
    int PossessionLostZone4 = 0,
    int PossessionLostZone5 = 0);

internal readonly record struct PlayerTickData(
    int Slot,
    // Kept as PlayerId in the API/archive schema for compatibility. Its value is
    // the FM database Person.Uid; a negative slot-derived value means UID unreadable.
    long PlayerId,
    TeamSide Team,
    bool IsBallHolder,
    float X,
    float Y,
    ushort SpeedCentimetersPerSecond,
    ushort? AngleDegrees,
    float Rating,
    bool IsSubstitute,
    bool IsOnPitch,
    int SubbedOnMinute,
    int SubbedOffMinute,
    int Penalties,
    int OwnGoals,
    int OverallPhysicalCondition,
    int MatchSharpness,
    int Goals,
    int Assists,
    float Xg,
    float Xa,
    int Shots,
    int ShotsOnTarget,
    int BlockedShots,
    int ClearCutChances,
    int HitWoodwork,
    int Dribbles,
    int Fouls,
    int Fouled,
    int Crosses,
    int CrossesCompleted,
    int Passes,
    int PassesCompleted,
    int ProgressivePasses,
    int KeyPasses,
    int TacklesAttempted,
    int TacklesWon,
    int KeyTackles,
    int Aerials,
    int AerialsWon,
    int Interceptions,
    int ThrowIns,
    int Corners,
    int DefensiveFreeKicks,
    int AttackingFreeKicks,
    int Clearances,
    int ShotsFaced,
    int SavesHeld,
    int SavesParried,
    int SavesTipped,
    float DistanceM,
    float Npxg = 0,
    float XgFaced = 0,
    float XgOnTargetFaced = 0,
    int SubbedOnTick = 0,
    int LeftPitchTick = 0,
    int LongShots = 0,
    int HalfChances = 0,
    int InjuredOffMinute = 0,
    int YellowCardMinute = 0,
    int SentOffMinute = 0,
    int ShortPassesAttempted = 0,
    int ShortPassesCompleted = 0,
    int MediumPassesAttempted = 0,
    int MediumPassesCompleted = 0,
    int LongPassesAttempted = 0,
    int LongPassesCompleted = 0,
    int SwitchesAttempted = 0,
    int SwitchesCompleted = 0,
    int KeyHeaders = 0,
    int BlocksAllTypes = 0,
    int DirectFreeKickGoals = 0,
    int FlaggedClearances = 0,
    int GoalsOutsideBox = 0,
    int FreeKickShots = 0,
    // Null for archives before 2.12; never infer live morale from profile metadata.
    int? Morale = null)
{
    [JsonIgnore] public bool PositionValid { get; init; }
    [JsonIgnore] public bool MovementValid { get; init; }

    [JsonIgnore]
    public RatingResearchPlayerData? RatingResearch { get; init; }

    [JsonPropertyName("ratingInputs")]
    public RatingResearchPlayerWireData? RatingInputs { get; init; }
}

internal sealed record RealtimeMatchMetadata(
    string MatchId,
    long StartedUnixMilliseconds,
    int CapturedTick,
    RealtimeTeamMetadata Home,
    RealtimeTeamMetadata Away,
    IReadOnlyList<RealtimePlayerMetadata> Players,
    string? MatchDate = null,
    float? HalfPitchWidth = null,
    float? HalfPitchLength = null,
    RealtimeCompetitionMetadata? Competition = null,
    uint PomUid = 0,
    string? StageName = null,
    string? RoundName = null,
    string? LegName = null);

internal readonly record struct RealtimeCompetitionMetadata(
    uint? Uid,
    string? Name,
    string? LogoPath,
    uint? PrimaryColour,
    uint? SecondaryColour,
    uint? TertiaryColour);

internal readonly record struct RealtimeTeamMetadata(
    uint? Uid,
    uint? ClubUid,
    string Name,
    uint? BackgroundColour,
    uint? ForegroundColour,
    uint? OutlineColour,
    string? LogoPath,
    RealtimeManagerMetadata? Manager = null,
    uint? IconForegroundColor = null,
    uint? IconBackgroundColor = null,
    uint? ShirtBackgroundColor = null,
    uint? ShirtForegroundColor = null,
    uint? ShirtOutlineColor = null,
    uint? GoalkeeperShirtBackgroundColor = null,
    uint? GoalkeeperShirtForegroundColor = null,
    uint? GoalkeeperShirtOutlineColor = null,
    byte? ShirtStyle = null,
    byte? ShirtBackType = null,
    byte? GoalkeeperShirtStyle = null,
    byte? GoalkeeperShirtBackType = null,
    uint? ShirtNumberColor = null,
    uint? ShirtNumberOutlineColor = null,
    uint? GoalkeeperShirtNumberColor = null,
    uint? GoalkeeperShirtNumberOutlineColor = null);

internal readonly record struct RealtimeManagerMetadata(
    uint? Uid,
    string? FirstName,
    string? SecondName,
    bool IsHumanControlled);

internal readonly record struct RealtimePlayerMetadata(
    int Slot,
    // Compatibility alias for Uid used by frame/event relationships.
    long PlayerId,
    uint? Uid,
    TeamSide Team,
    int? ShirtNumber,
    string? Position,
    string? FirstName,
    string? SecondName,
    string? CommonName,
    string DisplayName,
    string? PortraitPath,
    PlayerProfile? Profile,
    PlayerAttributes? Attributes,
    PlayerTacticalAssignment? InPossession,
    PlayerTacticalAssignment? OutOfPossession,
    IReadOnlyDictionary<string, int>? PositionFamiliarities = null,
    string? ShirtName = null,
    int? SquadNumber = null,
    IReadOnlyDictionary<string, FMMatchLens.Contracts.PlayerAttributeRange>? AttributeRanges = null,
    string? TransferValueText = null,
    string? WeeklyWageText = null);

internal static class PlayerPositionFamiliarity
{
    public static readonly string[] Labels =
    {
        "GK", "SW", "DL", "DC", "DR", "DM", "ML", "MC", "MR", "AML", "AMC", "AMR", "ST", "WBL", "WBR"
    };
}

internal readonly record struct PlayerTacticalAssignment(
    uint PositionMask,
    string Position,
    [property: JsonNumberHandling(JsonNumberHandling.WriteAsString | JsonNumberHandling.AllowReadingFromString)]
    ulong RoleDuty,
    string Role,
    string RoleAbbreviation,
    string? Duty);
