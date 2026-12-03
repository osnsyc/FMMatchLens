namespace FMMatchLens.Plugin.Memory;

internal sealed record MatchCaptureOptions(
    bool CaptureNonFirstTeams = false,
    bool CaptureNonLiveMatches = false,
    bool CaptureDetailedMatches = false);

internal static class MatchCaptureRules
{
    // Live paired capture is always enabled, independently of archive additions.
    public static bool AllowsBackgroundMatch(MatchCaptureOptions options, MatchInstanceIdentity? identity, uint nativeMode = 0)
    {
        var bothNonFirstTeams = identity is { HomeTeamType: > 0, AwayTeamType: > 0 };
        if (bothNonFirstTeams && !options.CaptureNonFirstTeams) return false;
        if (nativeMode == 1) return options.CaptureDetailedMatches;
        if (nativeMode != 0 || identity?.HomeTeamType is null || identity.AwayTeamType is null) return false;
        return bothNonFirstTeams || options.CaptureNonLiveMatches;
    }
}
