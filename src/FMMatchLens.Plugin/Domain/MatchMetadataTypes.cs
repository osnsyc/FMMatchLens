namespace FMMatchLens.Plugin.Domain;

internal enum TeamSide
{
    Home,
    Away
}

internal sealed record PlayerSeasonStats(
    PlayerSeasonStatsSlot? Friendly,
    PlayerSeasonStatsSlot? League,
    PlayerSeasonStatsSlot? Cup,
    PlayerSeasonStatsSlot? OtherCompetition,
    PlayerSeasonStatsSlot? International,
    PlayerSeasonStatsSlot? ClubTotal,
    PlayerSeasonStatsSlot? Unknown,
    PlayerSeasonStatsSlot? InternationalTotal);

internal sealed record PlayerSeasonStatsSlot(
    int? RatingSumTimes10,
    int? Minutes,
    int? Starts,
    int? SubstituteAppearances,
    int? Appearances,
    int? Goals,
    int? Assists,
    int? GoalsConceded,
    int? PenaltyAttempts,
    int? PenaltiesScored,
    int? PlayerOfMatchAwards,
    int? RedCards,
    int? YellowCards,
    int? CleanSheets,
    PlayerSeasonDetailedStats? Detailed);

// Existing TacklesAttempted/TacklesWon, HeadersAttempted/HeadersWon and Blocks
// retain raw shared words +0x0C/+0x0E/+0x10/+0x12/+0x40 for later role interpretation.
// SavesTipped (+0x32) and ExpectedGoalsOnTargetFacedTimes100 (+0x34) are
// also raw shared words: outfield players use them for cross subtypes.
internal sealed record PlayerSeasonDetailedStats(
    int? TeamGoals,
    int? TeamGoalsConceded,
    int? Wins,
    int? Losses,
    int? PassesAttempted,
    int? PassesCompleted,
    int? TacklesAttempted,
    int? TacklesWon,
    int? HeadersAttempted,
    int? HeadersWon,
    int? Dribbles,
    int? Fouls,
    int? Fouled,
    int? Shots,
    int? ShotsOnTarget,
    int? ErrorsLeadingToGoal,
    int? DistanceKmTimes10,
    int? Offsides,
    int? OpenPlayCrossesCompleted,
    int? KeyPasses,
    int? KeyTackles,
    int? Interceptions,
    int? ChancesCreated,
    int? Blocks,
    int? PossessionLost,
    int? PossessionWon,
    int? ExpectedGoalsTimes100,
    int? ExpectedAssistsTimes100,
    int? Clearances,
    int? GoalsOutsideBox,
    int? OpenPlayCrossesAttempted,
    int? ShotsOutsideBox,
    int? GoalsPreventedTimes100,
    int? Sprints,
    int? ProgressivePasses,
    int? PressesAttempted,
    int? PressesWon,
    int? OpenPlayKeyPasses,
    int? NonPenaltyExpectedGoalsTimes100,
    int? CrossesAttempted,
    int? CrossesCompleted,
    int? HeadersLost,
    int? ExpectedGoalsFacedTimes100 = null,
    int? SavesTipped = null,
    int? ExpectedGoalsOnTargetFacedTimes100 = null,
    int? KeyHeaders = null,
    int? DirectFreeKickGoals = null,
    int? SecondYellowCards = null,
    int? FreeKickShots = null,
    int? GoalsMinusExpectedGoalsTimes100 = null,
    int? DefensiveBlocks = null,
    int? ShortPassesAttempted = null,
    int? ShortPassesCompleted = null,
    int? MediumPassesAttempted = null,
    int? MediumPassesCompleted = null,
    int? LongPassesAttempted = null,
    int? LongPassesCompleted = null,
    int? SwitchesAttempted = null,
    int? SwitchesCompleted = null);

internal sealed record PlayerProfile(
    int? WeeklyWage,
    int? HeightCm,
    int? Condition,
    int? Morale,
    int? CurrentAbility,
    int? PotentialAbility,
    int? CurrentReputation,
    string? DateOfBirth = null,
    uint? NationUid = null,
    int? BodyType = null,
    uint? GuideValueGbp = null,
    int? InternationalApps = null,
    int? InternationalGoals = null,
    int? YouthApps = null,
    int? YouthGoals = null,
    int? MatchSharpness = null,
    PlayerSeasonStats? SeasonStats = null);

internal sealed record PlayerAttributes(
    IReadOnlyDictionary<string, int> Technical,
    IReadOnlyDictionary<string, int> Mental,
    IReadOnlyDictionary<string, int> Physical,
    IReadOnlyDictionary<string, int> Goalkeeping,
    string? Traits);
