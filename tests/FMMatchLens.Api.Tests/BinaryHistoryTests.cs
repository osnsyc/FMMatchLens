using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using FMMatchLens.Plugin.Domain;
using FMMatchLens.Plugin.Services;
using Xunit;

public sealed partial class V1Tests
{
    private static ArchiveScanResult ReadBinary(byte[] bytes)
    {
        var path = Path.Combine(Path.GetTempPath(), $"lens-binary-{Guid.NewGuid():N}.fmlens");
        try
        {
            File.WriteAllBytes(path, bytes);
            Assert.True(ArchiveReader.TryScan(path, 0, null, 1, int.MaxValue, true, out var scan, strict: true));
            return scan;
        }
        finally { File.Delete(path); }
    }

    [Fact]
    public async Task BinarySnapshotFreezesHistoryAndResumesBeforeMutableTail()
    {
        _f.Timeline.Begin(1);
        for (int tick = 1; tick <= 3; tick++) Assert.True(_f.Timeline.Append(LiveFixture.Raw(tick, 2)));
        var live = await Get("live");
        var sid = live.GetProperty("sessionId").GetString();
        var at = live.GetProperty("readToken").GetString();
        var last = LiveFixture.Raw(3, 2);
        last.Sequence++;
        last.FinishedByFlags = true;
        last.Home = last.Home with { Goals = 1 };
        Assert.True(_f.Timeline.Append(last));
        Assert.True(_f.Timeline.Append(LiveFixture.Raw(4, 2)));
        using var response = await _http.GetAsync($"live/{sid}/history?profile=analysis&at={at}");
        response.EnsureSuccessStatusCode();
        Assert.Equal("application/vnd.fmmatchlens.archive", response.Content.Headers.ContentType!.MediaType);
        Assert.Equal("2", response.Headers.GetValues("X-FMMatchLens-Frame-Count").Single());
        Assert.Equal("2", response.Headers.GetValues("X-FMMatchLens-Frame-Revision").Single());
        var through = JsonSerializer.Deserialize<JsonElement>(response.Headers.GetValues("X-FMMatchLens-Through").Single());
        Assert.Equal(live.GetProperty("revision").GetString(), through.GetProperty("revision").GetString());
        var bytes = await response.Content.ReadAsByteArrayAsync();
        var scan = ReadBinary(bytes);
        Assert.Equal(new[] { 1, 2 }, scan.Frames.Select(frame => frame.Tick));
        Assert.False(scan.Summary.Ended);
        var resume = response.Headers.GetValues("X-FMMatchLens-Resume").Single();
        var changes = (await Get($"live/{sid}/frames?profile=analysis&after={resume}")).GetProperty("items");
        Assert.Equal(new[] { 3, 3, 4 }, changes.EnumerateArray().Select(row => row.GetProperty("frame").GetProperty("tick").GetInt32()));
        Assert.Equal("replaceTail", changes[1].GetProperty("operation").GetString());
        Assert.Equal(1, changes[1].GetProperty("frame").GetProperty("home").GetProperty("goals").GetInt32());
        using var repeated = await _http.GetAsync($"live/{sid}/history?profile=analysis&at={at}");
        Assert.Equal(bytes, await repeated.Content.ReadAsByteArrayAsync());
        if (Environment.GetEnvironmentVariable("FMML_BINARY_FIXTURE") is { Length: > 0 } fixture)
        {
            // Export the current response to a new file, preserving the frozen 2.15 fixture.
            using var output = new FileStream(fixture, FileMode.CreateNew);
            JsonSerializer.Serialize(output, new { body = Convert.ToBase64String(bytes), matchId = scan.Summary.MatchId });
        }
        _now += 31_000;
        Assert.Equal(HttpStatusCode.Gone, (await _http.GetAsync($"live/{sid}/history?at={at}")).StatusCode);
    }

    [Fact]
    public async Task BinaryWindowPreservesCanonicalReplacementsNegativeIdsAndBounds()
    {
        _f.Timeline.Begin(1);
        for (int tick = 1; tick <= 5; ++tick)
        {
            var raw = LiveFixture.Raw(tick, 2);
            raw.Players[0] = raw.Players[0] with { PlayerId = -10011, X = 1.234f };
            raw.BallHolderPlayerId = -10011;
            Assert.True(_f.Timeline.Append(raw));
        }
        var replacement = LiveFixture.Raw(5, 2);
        replacement.Players[0] = replacement.Players[0] with { PlayerId = -10011, Goals = 2 };
        replacement.BallHolderPlayerId = -10011;
        replacement.Sequence++;
        replacement.FinishedByFlags = true;
        Assert.True(_f.Timeline.Append(replacement));
        var sid = _f.Timeline.Reads!.Current.Version.SessionId;
        var path = $"live/{sid}/history?fromTick=1&toTick=5&stride=2";
        using var response = await _http.GetAsync(path);
        response.EnsureSuccessStatusCode();
        Assert.False(response.Headers.Contains("X-FMMatchLens-Resume"));
        var scan = ReadBinary(await response.Content.ReadAsByteArrayAsync());
        Assert.Equal(new[] { 1, 3, 5 }, scan.Frames.Select(frame => frame.Tick));
        Assert.All(scan.Frames, frame => Assert.Equal(-10011, frame.Players[0].PlayerId));
        Assert.Equal(2, scan.Frames[^1].Players[0].Goals);
        Assert.InRange(scan.Frames[0].Players[0].X, 1.229f, 1.231f);
        Assert.Equal(HttpStatusCode.BadRequest, (await _http.GetAsync(path + "&participantIds=42")).StatusCode);
        using var empty = await _http.GetAsync($"live/{sid}/history?fromTick=100");
        Assert.Equal("0", empty.Headers.GetValues("X-FMMatchLens-Frame-Count").Single());
        _f.Timeline.MarkInterrupted(1);
        _f.Timeline.Begin(2);
        Assert.Equal(HttpStatusCode.Conflict, (await _http.GetAsync(path)).StatusCode);
    }
}
