namespace FMMatchLens.Contracts;

/// <summary>Optional capability. Only finished archives are visible. Id is opaque and stable across index rebuilds.</summary>
public interface IArchiveReader
{
    Task<ArchiveList> ListArchivesAsync(ArchiveFilter filter, CancellationToken cancellationToken = default);
    Task<ArchivePreview> ReadArchivePreviewAsync(string id, CancellationToken cancellationToken = default);
    Task<ArchiveEvents> ReadArchiveEventsAsync(string id, int offset = 0, int limit = 200,
        CancellationToken cancellationToken = default);
}

public sealed record ArchiveFilter(string Season = "all", string Scope = "all", uint? CompetitionUid = null,
    string Search = "", string From = "", string To = "", string Sort = "matchDate", bool Desc = true,
    int Page = 0, int PageSize = 50);
public sealed record ArchiveItem(string Id, string LegacyRef, string? DatabaseRef, string FileName,
    long StartedUnixMilliseconds, long? EndedUnixMilliseconds, int FrameCount, int FirstTick, int LastTick,
    string? HomeName, string? AwayName, string? MatchDate, int HomeGoals, int AwayGoals,
    bool? HomeManagerIsHumanControlled, bool? AwayManagerIsHumanControlled, string? PlayerResult,
    long FileSizeBytes, uint? CompetitionUid, string? CompetitionName, string? StageName, string? RoundName,
    string? LegName, uint? HomeClubUid, uint? AwayClubUid, long? DuplicateGroupId, bool Favorite, long? LastViewedAt,
    string? HomeLogo, string? AwayLogo, string? CompetitionLogo);
public sealed record ArchiveCompetition(uint Uid, string Name, int Count);
public sealed record ArchiveList(long Revision, bool Indexed, IReadOnlyList<ArchiveItem> Items, int Page, int PageSize,
    int PageCount, int TotalCount, int TotalLibrary, int ScopeCount, long StorageBytes,
    IReadOnlyList<ArchiveCompetition> Competitions, IReadOnlyList<string> Seasons);
public sealed record ArchiveTeamStats(double Xg, double PossessionTime, double Shots, double ShotsOnTarget,
    double ClearCutChances, double PassesAttempted, double PassesCompleted, double Corners, double Fouls,
    double ProgressivePasses, double FinalThirdPasses, double Crosses, double CrossesCompleted);
public sealed record ArchivePlayer(uint Uid, string? Name, TeamSide Side, double Rating);
public sealed record ArchivePreview(string Id, ArchiveTeamStats? Home, ArchiveTeamStats? Away,
    ArchivePlayer? PlayerOfTheMatch);
public sealed record ArchiveEvent(int SequenceIndex, int EventIndex, MatchEvent Event);
public sealed record ArchiveEvents(string Id, IReadOnlyList<ArchiveEvent> Items, int? NextOffset);
