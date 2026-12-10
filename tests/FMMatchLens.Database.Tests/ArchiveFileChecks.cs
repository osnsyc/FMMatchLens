using FMMatchLens.Plugin.Services;
using FMMatchLens.Plugin.Domain;
using FMMatchLens.Plugin.Persistence;
using System.Text.Json;

internal static class ArchiveFileChecks
{
    internal static async Task Run(string root)
    {
        void Check(bool condition, string message) { if (!condition) throw new Exception(message); }
        using var store = new MatchArchiveStore(root);
        store.Begin("raw-match", 100);
        store.Complete("raw-match");
        var bytes = File.ReadAllBytes(store.LastCompletedPath!);
        await using (var stream = store.OpenArchiveFile("raw-match"))
        {
            Check(stream is not null, "Raw file resolves a capture ID without frame decoding");
            using var output = new MemoryStream();
            await LocalApiServer.CopyArchiveBytesAsync(stream!, output, stream!.Length, CancellationToken.None);
            Check(bytes.SequenceEqual(output.ToArray()), "Binary transfer preserves every archive byte");
        }
        foreach (var id in new[] { "", "../raw-match", "..\\raw-match", "raw-match.fmlens", "missing" })
        {
            using var stream = store.OpenArchiveFile(id);
            Check(stream is null, "Missing IDs and client paths cannot be downloaded");
        }
        using var source = new MemoryStream(new byte[] { 1, 2, 3, 4 });
        using var limited = new MemoryStream();
        await LocalApiServer.CopyArchiveBytesAsync(source, limited, 2, CancellationToken.None);
        Check(limited.ToArray().SequenceEqual(new byte[] { 1, 2 }), "Transfer stops at the advertised length when a file grows");
        try
        {
            await LocalApiServer.CopyArchiveBytesAsync(source, limited, 3, CancellationToken.None);
            throw new Exception("Truncated transfer must fail");
        }
        catch (EndOfStreamException) { }
        using var cancellation = new CancellationTokenSource();
        cancellation.Cancel();
        try
        {
            await LocalApiServer.CopyArchiveBytesAsync(source, limited, 1, cancellation.Token);
            throw new Exception("Cancelled transfer must stop");
        }
        catch (OperationCanceledException) { }
        var frame = JsonSerializer.Deserialize<RealtimeTickFrame>("""
            {"matchId":"preview-match","sequence":1,"tick":1,"displayTick":1,
             "home":{"goals":0},"away":{},"players":[],
             "momentumEvents":[],"momentum":[],"rollingMomentum":[]}
            """, DatabaseJson.Options)!;
        store.Begin("preview-match", 200);
        store.Append(frame);
        store.Append(frame with { Sequence = 2, Tick = 2, DisplayTick = 2, Home = frame.Home with { Goals = 1 } });
        store.Complete("preview-match");
        Check(store.TryReadPreview("preview-match", out var preview), "Legacy preview resolves the archive");
        var json = JsonSerializer.SerializeToElement(preview, DatabaseJson.Options);
        var frames = json.GetProperty("frames");
        Check(frames.GetArrayLength() == 1 && frames[0].GetProperty("tick").GetInt32() == 2 &&
            frames[0].GetProperty("home").GetProperty("goals").GetInt32() == 1,
            "Preview returns only the final frame, without a replay frame query");
        Check(!store.TryReadPreview("../preview-match", out _), "Preview rejects client paths");
        Console.WriteLine("Raw archive resolution and binary transfer checks passed.");
    }
}
