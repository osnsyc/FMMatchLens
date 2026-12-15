using System.Diagnostics;
using System.IO.Compression;
using System.Text.Json;
using FMMatchLens.Contracts;
using FMMatchLens.Plugin.Api.V1;
using FMMatchLens.Plugin.Queries;
using FMMatchLens.Plugin.Services;
using Xunit;
using Xunit.Abstractions;

public sealed class ArchiveProbe(ITestOutputHelper log)
{
    [ProbeFact]
    public async Task ReplayBinaryHistory()
    {
        var file = Environment.GetEnvironmentVariable("FMML_V1_PROBE")!;
        Assert.True(ArchiveReader.TryScan(file, 0, null, 1, int.MaxValue, true, out var scan, strict: true));
        Assert.NotNull(scan.Metadata);
        Assert.True(scan.Frames.Count > 1);
        var source = new LiveReadStore();
        source.Begin(scan.Summary.MatchId);
        var events = new MomentumEventReconciler();
        int count = 0;
        foreach (var frame in scan.Frames)
            source.Commit(frame, scan.Metadata, false, events.Apply(frame.Tick, frame.MomentumEvents), 0, ++count, 0, false);
        using var f = new LiveFixture();
        var queries = new MatchQueryService(source, LensAvailability.Ready, () => 0);
        using var server = new LocalApiServer(f.Timeline, f.Store, f.Graphics, queries: queries, options: new ApiOptions(Clock: () => 0));
        using var http = ApiTestHost.Start(server);
        http.Timeout = TimeSpan.FromMinutes(1);
        var path = $"v1/live/{queries.Current.Status.SessionId}/history?profile=analysis";
        var timer = Stopwatch.StartNew();
        using var response = await http.GetAsync(path);
        response.EnsureSuccessStatusCode();
        var bytes = await response.Content.ReadAsByteArrayAsync();
        var cold = timer.ElapsedMilliseconds;
        timer.Restart();
        using var warm = await http.GetAsync(path);
        var warmBytes = await warm.Content.ReadAsByteArrayAsync();
        var cached = timer.ElapsedMilliseconds;
        Assert.Equal(bytes, warmBytes);
        var resume = response.Headers.GetValues("X-FMMatchLens-Resume").Single();
        using var tail = await http.GetAsync($"v1/live/{queries.Current.Status.SessionId}/frames?profile=analysis&after={resume}");
        tail.EnsureSuccessStatusCode();
        var json = await tail.Content.ReadAsStringAsync();
        using var document = JsonDocument.Parse(json);
        Assert.Equal(scan.Frames[^1].Tick, Assert.Single(document.RootElement.GetProperty("items").EnumerateArray())
            .GetProperty("frame").GetProperty("tick").GetInt32());
        if (Environment.GetEnvironmentVariable("FMML_BINARY_OUTPUT") is { Length: > 0 } output)
        {
            File.WriteAllBytes(output, bytes);
            File.WriteAllText(output + ".tail.json", json);
            File.WriteAllText(output + ".info.json", JsonSerializer.Serialize(new { matchId = scan.Summary.MatchId,
                frames = count, coldMs = cold, warmMs = cached, bytes = bytes.Length,
                through = JsonSerializer.Deserialize<JsonElement>(response.Headers.GetValues("X-FMMatchLens-Through").Single()) }));
        }
        log.WriteLine($"BINARY frames={count} bytes={bytes.Length} coldMs={cold} warmMs={cached}");
    }

    private sealed class ProbeFactAttribute : FactAttribute
    {
        public ProbeFactAttribute()
        {
            if (string.IsNullOrEmpty(Environment.GetEnvironmentVariable("FMML_V1_PROBE")))
                Skip = "Set FMML_V1_PROBE to opt in to the full archive wire comparison.";
        }
    }

    [ProbeFact]
    public async Task ReplayAnalysisPages()
    {
        // Opt in with a trusted ordered match. Keep captures and cursors out of the repository.
        if (Environment.GetEnvironmentVariable("FMML_V1_PROBE") is not { Length: > 0 } file) return;
        Assert.True(ArchiveReader.TryScan(file, 0, null, 1, int.MaxValue, true, out var scan, strict: true));
        Assert.NotNull(scan.Metadata);
        var output = Directory.CreateTempSubdirectory("lens-pages-").FullName;
        var source = new LiveReadStore();
        source.Begin(scan.Summary.MatchId);
        var events = new MomentumEventReconciler();
        int count = 0;
        foreach (var frame in scan.Frames)
            source.Commit(frame, scan.Metadata, false, events.Apply(frame.Tick, frame.MomentumEvents), 0, ++count, 0, false);
        source.Finish("ended");
        using var f = new LiveFixture();
        var queries = new MatchQueryService(source, LensAvailability.Ready, () => 0);
        using var server = new LocalApiServer(f.Timeline, f.Store, f.Graphics, queries: queries,
            options: new ApiOptions(Clock: () => 0));
        using var http = ApiTestHost.Start(server);
        http.DefaultRequestHeaders.AcceptEncoding.ParseAdd("gzip");
        var prefix = $"v1/live/{queries.Current.Status.SessionId}/frames?profile=analysis&limit=720";
        string? cursor = null;
        int page = 0, index = 0, largest = 0;
        long raw = 0, wire = 0, baseline = 0;
        var timer = new Stopwatch();
        do
        {
            timer.Start();
            using var response = await http.GetAsync(prefix + (cursor == null ? "" : "&cursor=" + cursor));
            response.EnsureSuccessStatusCode();
            var bytes = await response.Content.ReadAsByteArrayAsync();
            timer.Stop();
            wire += bytes.Length;
            using var payload = new MemoryStream();
            if (response.Content.Headers.ContentEncoding.Contains("gzip"))
            {
                using var gzip = new GZipStream(new MemoryStream(bytes), CompressionMode.Decompress);
                gzip.CopyTo(payload);
            }
            else payload.Write(bytes);
            var data = payload.ToArray();
            raw += data.Length;
            largest = Math.Max(largest, data.Length);
            using var doc = JsonDocument.Parse(data);
            var rows = doc.RootElement.GetProperty("items");
            Assert.InRange(rows.GetArrayLength(), 1, 720);
            var name = Path.Combine(output, $"{page++:D5}");
            using (var compact = new GZipStream(File.Create(name + ".page.gz"), CompressionLevel.Fastest))
                compact.Write(data);
            using (var expected = new GZipStream(File.Create(name + ".full.gz"), CompressionLevel.Fastest))
            {
                foreach (var row in rows.EnumerateArray())
                {
                    Assert.False(row.TryGetProperty("parts", out _));
                    var full = JsonSerializer.SerializeToUtf8Bytes(scan.Frames[index++].ToWireFrame(), ApiServer.Json);
                    baseline += full.Length;
                    expected.Write(full);
                    expected.WriteByte(10);
                }
            }
            cursor = doc.RootElement.GetProperty("nextCursor").GetString();
        } while (cursor != null);
        Assert.Equal(count, index);
        log.WriteLine($"PROBE {output} frames={count} pages={page} fullRows={baseline} analysis={raw} gzip={wire} max={largest} httpMs={timer.ElapsedMilliseconds}");
    }
}
