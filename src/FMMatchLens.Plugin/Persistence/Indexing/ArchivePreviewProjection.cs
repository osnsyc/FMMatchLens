using FMMatchLens.Plugin.Domain;
using FMMatchLens.Plugin.Services;
namespace FMMatchLens.Plugin.Persistence.Indexing;
internal static class ArchivePreviewProjection
{
    // h/a: xG, possession, shots, on-target, chances, passes, completions, corners, fouls,
    // progressive passes, final-third passes, crosses, completed crosses.
    // p: UID, isHome (0/1), rating. s: stage, round, leg (nullable strings).
    internal static object Create(ArchiveScanResult scan)
    {
        var frame = scan.Frames.LastOrDefault();
        var metadata = scan.Metadata;
        var pom = metadata?.Players.Where(p => metadata.PomUid != 0 && (p.Uid ?? p.PlayerId) == metadata.PomUid).Take(1).ToArray()
            ?? Array.Empty<RealtimePlayerMetadata>();
        var player = frame?.Players.Where(p => pom.Any(m => m.PlayerId == p.PlayerId)).Take(1).ToArray()
            ?? Array.Empty<PlayerTickData>();
        return new {
            s = new[] { metadata?.StageName, metadata?.RoundName, metadata?.LegName },
            h = frame is null ? null : Statistics(frame.Home),
            a = frame is null ? null : Statistics(frame.Away),
            p = pom.Length == 0 || player.Length == 0 ? null : new double[]
                { metadata!.PomUid, pom[0].Team == TeamSide.Home ? 1 : 0, player[0].Rating }
        };
    }
    private static double[] Statistics(TeamTickData t) => new double[]
        { t.Xg, t.PossessionTime, t.Shots, t.ShotsOnTarget, t.ClearCutChances, t.Passes, t.PassesCompleted, t.Corners, t.Fouls,
            t.ProgressivePasses, t.FinalThirdPasses, t.Crosses, t.CrossesCompleted };
}
