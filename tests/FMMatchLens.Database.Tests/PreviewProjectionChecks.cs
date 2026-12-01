using System.Text.Json;
using FMMatchLens.Plugin.Domain;
using FMMatchLens.Plugin.Persistence;
using FMMatchLens.Plugin.Persistence.Indexing;
using FMMatchLens.Plugin.Services;

internal static class PreviewProjectionChecks
{
    internal static void Run()
    {
        var metadata = JsonSerializer.Deserialize<RealtimeMatchMetadata>("""
            {"pomUid":42,"home":{"uid":1,"clubUid":11,"name":"Home"},"away":{"uid":2,"name":"Away"},
             "players":[{"playerId":7,"uid":42,"displayName":"Winner","team":"home"},
                        {"playerId":8,"uid":43,"displayName":"Other","team":"away"}]}
            """, DatabaseJson.Options)!;
        var frame = JsonSerializer.Deserialize<RealtimeTickFrame>("""
            {"tick":999,"home":{"xg":1.5,"shots":10,"possessionTime":60,"passes":100,"passesCompleted":80,"progressivePasses":25,"finalThirdPasses":17,"crosses":12,"crossesCompleted":5},
             "away":{"xg":0.5,"shots":5,"possessionTime":40,"progressivePasses":15,"finalThirdPasses":9,"crosses":6,"crossesCompleted":2},
             "players":[{"playerId":7,"rating":8.2,"x":10},{"playerId":8,"rating":9.5}]}
            """, DatabaseJson.Options)!;
        var scan = new ArchiveScanResult(null!, metadata, new[] { metadata }, new[] { frame });
        var json = JsonSerializer.SerializeToElement(ArchivePreviewProjection.Create(scan), DatabaseJson.Options);
        if (json.GetProperty("h").GetArrayLength() != 13 ||
            json.GetProperty("h")[6].GetInt32() != 80 ||
            !json.GetProperty("h").EnumerateArray().Skip(9).Select(v => v.GetInt32()).SequenceEqual(new[] {25,17,12,5}) ||
            !json.GetProperty("a").EnumerateArray().Skip(9).Select(v => v.GetInt32()).SequenceEqual(new[] {15,9,6,2}) ||
            json.GetProperty("p")[0].GetInt32() != 42 ||
            json.GetProperty("p")[1].GetInt32() != 1 ||
            json.GetProperty("p")[2].GetSingle() != 8.2f ||
            json.EnumerateObject().Count() != 4 || json.GetProperty("s").GetArrayLength() != 3 || json.GetRawText().Length > 250)
            throw new Exception("Compact JSON contains fixture names, statistical vectors and explicit POM UID, side and rating.");
        var noWinner = scan with { Metadata = metadata with { PomUid = 0 } };
        var missing = JsonSerializer.SerializeToElement(ArchivePreviewProjection.Create(noWinner), DatabaseJson.Options);
        if (missing.GetProperty("p").ValueKind != JsonValueKind.Null)
            throw new Exception("Do not infer player of the match from highest rating.");
        Console.WriteLine("Compact preview projection checks passed.");
    }
}
