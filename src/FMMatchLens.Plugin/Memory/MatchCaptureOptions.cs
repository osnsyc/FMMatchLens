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
        if (nativeMode == 1) return options.CaptureDetailedMatches;
        if (nativeMode != 0 || identity?.HomeTeamType is not { } home || identity.AwayTeamType is not { } away) return false;
        return home == 0 && away == 0 ? options.CaptureNonLiveMatches : options.CaptureNonFirstTeams;
    }
}
