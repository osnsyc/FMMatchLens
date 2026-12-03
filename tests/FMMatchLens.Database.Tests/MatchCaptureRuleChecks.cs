using FMMatchLens.Plugin.Memory;

internal static class MatchCaptureRuleChecks
{
    internal static void Run()
    {
        void Check(MatchCaptureOptions options, byte? home, byte? away, bool mode0, bool mode1)
        {
            var identity = new MatchInstanceIdentity(1, 2, null, null, null, null)
                { HomeTeamType = home, AwayTeamType = away };
            if (MatchCaptureRules.AllowsBackgroundMatch(options, identity, 0) != mode0 ||
                MatchCaptureRules.AllowsBackgroundMatch(options, identity, 1) != mode1 ||
                MatchCaptureRules.AllowsBackgroundMatch(options, identity, 2))
                throw new Exception($"Capture switches failed: options={options}, team types={home}/{away}");
        }

        var detailedOnly = new MatchCaptureOptions(CaptureDetailedMatches: true);
        Check(detailedOnly, 0, 0, false, true);
        Check(detailedOnly, 0, 3, false, true);
        Check(detailedOnly, 10, 0, false, true);
        Check(detailedOnly, 3, 10, false, false);
        Check(detailedOnly, 3, 3, false, false);
        // Missing observations cannot establish that both teams are non-first teams.
        Check(detailedOnly, null, 3, false, true);
        Check(detailedOnly, 3, null, false, true);

        var nonLiveOnly = new MatchCaptureOptions(CaptureNonLiveMatches: true);
        Check(nonLiveOnly, 0, 0, true, false);
        Check(nonLiveOnly, 0, 3, true, false);
        Check(nonLiveOnly, 10, 0, true, false);
        Check(nonLiveOnly, 3, 10, false, false);

        var nonFirstOnly = new MatchCaptureOptions(CaptureNonFirstTeams: true);
        Check(nonFirstOnly, 3, 10, true, false);
        Check(nonFirstOnly, 0, 3, false, false);
        Check(nonFirstOnly, 0, 0, false, false);

        var detailedAndNonFirst = new MatchCaptureOptions(CaptureNonFirstTeams: true, CaptureDetailedMatches: true);
        Check(detailedAndNonFirst, 3, 10, true, true);
        Check(detailedAndNonFirst, 0, 3, false, true);
        Check(detailedAndNonFirst, 0, 0, false, true);
        var all = new MatchCaptureOptions(true, true, true);
        Check(all, 3, 10, true, true);
        Check(all, 0, 3, true, true);
        Check(all, 0, 0, true, true);
        Check(new(), 3, 10, false, false);
        Console.WriteLine("Match capture rule checks passed.");
    }
}
