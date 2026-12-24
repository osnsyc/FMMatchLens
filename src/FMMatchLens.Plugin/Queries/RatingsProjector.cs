using FMMatchLens.Contracts;
using FMMatchLens.Plugin.Domain;
using Side = FMMatchLens.Contracts.TeamSide;

namespace FMMatchLens.Plugin.Queries;

internal sealed partial class MatchView
{
    internal static RatingsSnapshot ProjectRatings(RealtimeTickFrame frame, IEnumerable<PlayerTickData> players) =>
        new(frame.RatingResearchForFrame is { } model ? Project(model) : null,
            Array.AsReadOnly(players.Select(p => new PlayerRating(p.Slot, p.PlayerId, Uid(p.PlayerId), (Side)p.Team,
                p.Rating, p.RatingResearch is { } rating ? Project(rating) : null)).ToArray()));

    private static RatingModel Project(RatingResearchMatchData v) => new()
    {
        RatingBaseCondition = v.RatingBaseCondition,
        MatchPhase = v.MatchPhase,
        EventRewardBranch = v.EventRewardBranch,
        ActiveBaseline = v.ActiveBaseline,
        HomeBackgroundInput = v.HomeBackgroundInput,
        AwayBackgroundInput = v.AwayBackgroundInput,
    };

    private static RatingInputs Project(RatingResearchPlayerData v) => new()
    {
        Stats = Project(v.Stats),
        InternalW25 = v.InternalW25,
        InternalW24 = v.InternalW24,
        SpecialW2C = v.SpecialW2C,
        SpecialW2D = v.SpecialW2D,
        SpecialW2E = v.SpecialW2E,
        SpecialW2F = v.SpecialW2F,
        SpecialW30 = v.SpecialW30,
        SpecialW31 = v.SpecialW31,
        RawInternalRating = v.RawInternalRating,
        InPossessionRoleDuty = v.InPossessionRoleDuty,
        OutOfPossessionRoleDuty = v.OutOfPossessionRoleDuty,
        SpecialConditionA = v.SpecialConditionA,
        SpecialConditionB = v.SpecialConditionB,
        TeamAEventCounterCandidate = v.TeamAEventCounterCandidate,
        TeamBEventCounterCandidate = v.TeamBEventCounterCandidate,
        TeamAEventAdjustmentCandidate = v.TeamAEventAdjustmentCandidate,
        TeamBEventAdjustmentCandidate = v.TeamBEventAdjustmentCandidate,
        TotalEligibleDuration = v.TotalEligibleDuration,
        Events = Array.AsReadOnly(v.RatingEventsRaw.Select(b => (IReadOnlyList<byte>)Array.AsReadOnly(b.ToArray())).ToArray())
    };

    private static RatingCounters Project(RatingStatsInputs v) => new()
    {
        ExpectedGoals = v.ExpectedGoals,
        OpenPlayXa = v.OpenPlayXa,
        Goals = v.Goals,
        PenaltyAttempts = v.PenaltyAttempts,
        Penalties = v.Penalties,
        OwnGoals = v.OwnGoals,
        Shots = v.Shots,
        ShotsOnTarget = v.ShotsOnTarget,
        SavesHeld = v.SavesHeld,
        SavesParried = v.SavesParried,
        SavesTipped = v.SavesTipped,
        DefensiveBlocksCandidate = v.DefensiveBlocksCandidate,
        PenaltiesFaced = v.PenaltiesFaced,
        PenaltiesSaved = v.PenaltiesSaved,
        Assists = v.Assists,
        ChancesCreated = v.ChancesCreated,
        Dribbles = v.Dribbles,
        Fouls = v.Fouls,
        Fouled = v.Fouled,
        YellowCards = v.YellowCards,
        RedCards = v.RedCards,
        OpenPlayKeyPasses = v.OpenPlayKeyPasses,
        TacklesAttempted = v.TacklesAttempted,
        TacklesWon = v.TacklesWon,
        AerialsAttempted = v.AerialsAttempted,
        AerialsWon = v.AerialsWon,
        Interceptions = v.Interceptions,
        GoalMistakes = v.GoalMistakes,
        TeamGoalsWhileOnPitchCandidate = v.TeamGoalsWhileOnPitchCandidate,
        TeamConcededWhileOnPitchCandidate = v.TeamConcededWhileOnPitchCandidate,
        PossessionWonCandidate = v.PossessionWonCandidate,
        Clearances = v.Clearances,
        HighCrossesAttempted = v.HighCrossesAttempted,
        LowCrossesAttempted = v.LowCrossesAttempted,
        HighCrossesCompleted = v.HighCrossesCompleted,
        LowCrossesCompleted = v.LowCrossesCompleted,
        GoalsConceded = v.GoalsConceded,
        Offsides = v.Offsides,
        HeadersLost = v.HeadersLost,
        PossessionLost = v.PossessionLost,
        PressesAttempted = v.PressesAttempted,
        PressesWon = v.PressesWon,
        ShortPassesAttemptedCandidate = v.ShortPassesAttemptedCandidate,
        LongPassesAttemptedCandidate = v.LongPassesAttemptedCandidate,
        ShortPassesCompletedCandidate = v.ShortPassesCompletedCandidate,
        LongPassesCompletedCandidate = v.LongPassesCompletedCandidate,
        ShotsOutsideBox = v.ShotsOutsideBox,
        Sprints = v.Sprints,
    };
}
