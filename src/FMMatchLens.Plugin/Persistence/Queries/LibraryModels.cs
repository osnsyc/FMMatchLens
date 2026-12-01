using FMMatchLens.Plugin.Services;
namespace FMMatchLens.Plugin.Persistence.Queries;

internal sealed record LibraryQuery(
    string Season = "all", string SaveId = "all", string Scope = "all", uint? CompetitionUid = null,
    string Search = "", string From = "", string To = "", string Sort = "matchDate",
    bool Desc = true, int Page = 0, int PageSize = 50);

internal sealed record LibraryCompetition(uint Uid, string Name, int Count, string? Logo);
internal sealed record LibraryPage(IReadOnlyList<MatchArchiveSummary> Items, int Page, int PageCount,
    int TotalCount, int TotalLibrary, int ScopeCount, long StorageBytes,
    IReadOnlyList<LibraryCompetition> Competitions, IReadOnlyList<string> Seasons, IReadOnlyList<string> Saves);
internal sealed record LibraryPreferences(Dictionary<string, bool> Favorites, Dictionary<string, long> Viewed);
