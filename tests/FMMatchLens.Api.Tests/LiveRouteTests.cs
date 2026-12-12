using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using FMMatchLens.Contracts;
using FMMatchLens.Plugin.Api.V1;
using FMMatchLens.Plugin.Sdk;
using FMMatchLens.Plugin.Services;
using Xunit;

public sealed partial class V1Tests
{
    [Fact]
    public async Task SharedVersionsAndConditionalResponses()
    {
        Assert.Equal("waiting", (await Get("live")).GetProperty("state").GetString());
        using var api = new LensProvider(_f.Timeline.Reads!, false);
        api.SetAvailability(LensAvailability.Ready);
        _f.Timeline.Begin(1);
        _f.Timeline.Append(LiveFixture.Raw(1, 2));
        var response = await _http.GetAsync("live");
        var info = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(api.Status.SessionId, info.GetProperty("sessionId").GetString());
        using var conditional = new HttpRequestMessage(HttpMethod.Get, "live");
        conditional.Headers.IfNoneMatch.Add(response.Headers.ETag!);
        Assert.Equal(HttpStatusCode.NotModified, (await _http.SendAsync(conditional)).StatusCode);
        var path = $"live/{api.Status.SessionId}/";
        var at = info.GetProperty("readToken").GetString();
        var snapshot = await Get(path + "snapshot?include=summary,motion&participantIds=42&at=" + at);
        Assert.Equal(1, snapshot.GetProperty("motion").GetProperty("players").GetArrayLength());
        Assert.False(snapshot.TryGetProperty("statistics", out _));
        Assert.Equal(api.Status.Revision.ToString(), snapshot.GetProperty("through").GetProperty("revision").GetString());
        var meta = await Get(path + "metadata");
        Assert.Equal(2, meta.GetProperty("metadata").GetProperty("players").GetArrayLength());
        Assert.Equal(HttpStatusCode.BadRequest, (await _http.GetAsync(path + "frames?limit=0")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await _http.GetAsync(path + "frames?participantIds=5000000000")).StatusCode);
        _now += 31_000;
        Assert.Equal(HttpStatusCode.Gone, (await _http.GetAsync(path + "metadata?at=" + at)).StatusCode);
        _f.Timeline.MarkInterrupted(1);
        _f.Timeline.Begin(1);
        Assert.Equal(HttpStatusCode.Conflict, (await _http.GetAsync(path + "frames")).StatusCode);
    }

    [Fact]
    public async Task CursorFreezesHistoryAndDeliversTerminalReplacement()
    {
        _f.Timeline.Begin(1);
        _f.Timeline.Append(LiveFixture.Raw(1));
        var last = LiveFixture.Raw(2);
        _f.Timeline.Append(last);
        var path = $"live/{_f.Timeline.Reads!.Current.Version.SessionId}/";
        var page = await Get(path + "frames?limit=1");
        var cursor = page.GetProperty("nextCursor").GetString();
        var resumed = await Get(path + "frames?after=" + page.GetProperty("resumeCursor").GetString());
        Assert.Equal("2", resumed.GetProperty("items")[0].GetProperty("frameRevision").GetString());
        last.Sequence++;
        last.FinishedByFlags = true;
        _f.Timeline.Append(last);
        Assert.Equal(HttpStatusCode.BadRequest, (await _http.GetAsync(path + "frames?profile=motion&cursor=" + cursor)).StatusCode);
        var end = await Get(path + "frames?cursor=" + cursor);
        Assert.Equal("2", end.GetProperty("through").GetProperty("frameRevision").GetString());
        var next = await Get(path + "frames?after=" + end.GetProperty("resumeCursor").GetString());
        Assert.Equal("replaceTail", next.GetProperty("items")[0].GetProperty("operation").GetString());
        var events = await Get(path + "events");
        var updates = await Get(path + "events/updates?after=" + events.GetProperty("resumeCursor").GetString());
        Assert.Empty(updates.GetProperty("items").EnumerateArray());
        using var otherClient = new HttpClient(new HttpClientHandler { UseProxy = false })
        {
            BaseAddress = _http.BaseAddress
        };
        Assert.Equal(HttpStatusCode.OK, (await otherClient.GetAsync(path + "frames?cursor=" + cursor)).StatusCode);
    }

    [Fact]
    public async Task LiveValidatorMatchesFrozenBodyDuringCapture()
    {
        _f.Timeline.Begin(1);
        _f.Timeline.Append(LiveFixture.Raw(1));
        using var stop = new CancellationTokenSource();
        var writer = Task.Run(async () =>
        {
            for (int tick = 2; tick <= 512 && !stop.IsCancellationRequested; ++tick)
            {
                _f.Timeline.Append(LiveFixture.Raw(tick));
                await Task.Yield();
            }
        });
        try
        {
            for (int i = 0; i < 32; ++i)
            {
                using var response = await _http.GetAsync("live");
                response.EnsureSuccessStatusCode();
                var info = await response.Content.ReadFromJsonAsync<JsonElement>();
                var availability = Enum.Parse<LensAvailability>(info.GetProperty("availability").GetString()!, true);
                var sid = info.GetProperty("sessionId").GetString();
                var revision = info.GetProperty("revision").GetString();
                var version = $"{availability}:{sid}:{revision}";
                var expected = "W/\"" + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(version))) + "\"";
                Assert.Equal(expected, response.Headers.ETag!.ToString());
                var snapshot = await Get($"live/{sid}/snapshot?at=" + info.GetProperty("readToken").GetString());
                Assert.Equal(revision, snapshot.GetProperty("through").GetProperty("revision").GetString());
            }
        }
        finally
        {
            stop.Cancel();
            await writer;
        }
    }

    [Fact]
    public async Task OversizedItemIsRecoverableAndHasAContinuation()
    {
        using var server = new LocalApiServer(_f.Timeline, _f.Store, _f.Graphics,
            v1: new ApiOptions(ItemBytes: 1024));
        using var client = LegacyTests.Start(server);
        _f.Timeline.Begin(1);
        _f.Timeline.Append(LiveFixture.Raw(1));
        _f.Timeline.Append(LiveFixture.Raw(2));
        var path = $"v1/live/{_f.Timeline.Reads!.Current.Version.SessionId}/";
        var page = await client.GetFromJsonAsync<JsonElement>(path + "frames");
        Assert.True(page.GetProperty("hasMore").GetBoolean());
        var part = page.GetProperty("items")[0].GetProperty("parts")[0].GetString();
        var restored = JsonSerializer.Deserialize<JsonElement>(await client.GetByteArrayAsync(path + "parts/" + part));
        Assert.Equal(1, restored.GetProperty("frame").GetProperty("tick").GetInt32());
    }
}
