using System.Diagnostics;
using System.Net;
using System.Net.Http.Json;
using System.Net.Sockets;
using System.Net.WebSockets;
using System.Text.Json;
using FMMatchLens.Plugin.Services;
using Xunit;
using Xunit.Abstractions;

public sealed class LegacyTests(ITestOutputHelper log)
{
    private static HttpClient Start(LocalApiServer server)
    {
        using var probe = new TcpListener(IPAddress.Loopback, 0);
        probe.Start();
        var port = ((IPEndPoint)probe.LocalEndpoint).Port;
        probe.Stop();
        server.Start(port);
        return new HttpClient(new HttpClientHandler { UseProxy = false })
        {
            BaseAddress = new Uri($"http://127.0.0.1:{port}/api/"), Timeout = TimeSpan.FromSeconds(10)
        };
    }

    private async Task<JsonElement> Get(HttpClient client, string path)
    {
        var watch = Stopwatch.StartNew();
        var bytes = await client.GetByteArrayAsync(path);
        log.WriteLine($"{path} {bytes.Length} B {watch.Elapsed.TotalMilliseconds:F1} ms");
        return JsonSerializer.Deserialize<JsonElement>(bytes);
    }

    [Fact]
    public async Task WaitingAndErrors()
    {
        using var f = new LiveFixture();
        using var server = new LocalApiServer(f.Timeline, f.Store, f.Graphics);
        using var http = Start(server);
        Assert.Equal("waiting", (await Get(http, "health")).GetProperty("status").GetString());
        Assert.Equal("null", await http.GetStringAsync("match/current"));
        Assert.Equal("null", await http.GetStringAsync("match/meta"));
        Assert.Equal(67, (await http.GetByteArrayAsync("match/frames")).Length);
        Assert.False((await Get(http, "library/status")).GetProperty("enabled").GetBoolean());
        Assert.Equal(0, (await Get(http, "archives")).GetProperty("totalCount").GetInt32());
        foreach (var path in new[] { "unknown", "archives/missing/preview", "archives/missing/file", "assets/person/1/portrait" })
            Assert.Equal(HttpStatusCode.NotFound, (await http.GetAsync(path)).StatusCode);
        foreach (var path in new[] { "matches", "matches/1/preview", "refresh", "preferences" })
        {
            using var request = new HttpRequestMessage(path is "refresh" or "preferences" ? HttpMethod.Post : HttpMethod.Get, "library/" + path);
            using var result = await http.SendAsync(request);
            Assert.Equal(HttpStatusCode.ServiceUnavailable, result.StatusCode);
            Assert.Equal("{\"error\":\"database_disabled\"}", await result.Content.ReadAsStringAsync());
        }
        Assert.Equal(HttpStatusCode.NoContent, (await http.SendAsync(new HttpRequestMessage(HttpMethod.Options, "health"))).StatusCode);
        Assert.Equal(HttpStatusCode.MethodNotAllowed, (await http.PostAsync("archives/x/file", null)).StatusCode);
    }

    [Fact]
    public async Task LivePagesSocketAndArchive()
    {
        using var f = new LiveFixture();
        using var server = new LocalApiServer(f.Timeline, f.Store, f.Graphics);
        f.Timeline.Begin(1);
        foreach (int tick in new[] { 1, 3, 4, 7 }) Assert.True(f.Timeline.Append(LiveFixture.Raw(tick)));
        using var http = Start(server);
        var current = await Get(http, "match/current");
        var id = current.GetProperty("matchId").GetString();
        Assert.Equal("home", current.GetProperty("possessionTeam").GetString());
        Assert.Equal(id, (await Get(http, "match/meta")).GetProperty("matchId").GetString());
        Assert.Equal(4, (await Get(http, "match/status")).GetProperty("frameCount").GetInt32());
        var page = await Get(http, "match/frames?fromTick=3&toTick=7&stride=2&limit=2");
        Assert.Equal(new[] { 3, 7 }, page.GetProperty("frames").EnumerateArray().Select(x => x.GetProperty("tick").GetInt32()));
        Assert.Equal(0, (await Get(http, "match/momentum/events")).GetProperty("events").GetArrayLength());
        Assert.Equal(0, (await Get(http, "match/momentum/updates?after=5")).GetProperty("updates").GetArrayLength());
        using var ws = new ClientWebSocket();
        ws.Options.Proxy = null;
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        await ws.ConnectAsync(new Uri($"ws://127.0.0.1:{http.BaseAddress!.Port}/ws"), timeout.Token);
        Assert.Equal("connection_status", (await Receive(ws, timeout.Token)).GetProperty("type").GetString());
        var initial = await Receive(ws, timeout.Token);
        Assert.Equal("realtime_tick", initial.GetProperty("type").GetString());
        Assert.Equal(7, initial.GetProperty("payload").GetProperty("tick").GetInt32());
        f.Timeline.MarkEnded(1);
        Assert.Equal("ended", (await Get(http, "match/status")).GetProperty("status").GetString());
        Assert.Equal(1, (await Get(http, $"archives/{id}/preview")).GetProperty("frames").GetArrayLength());
        using var file = await http.GetAsync($"archives/{id}/file");
        Assert.Equal(Path.GetFileName(f.Store.LastCompletedPath),
            Uri.UnescapeDataString(file.Headers.GetValues("X-Archive-File-Name").Single()));
        Assert.Equal(File.ReadAllBytes(f.Store.LastCompletedPath!), await file.Content.ReadAsByteArrayAsync());
    }

    private static async Task<JsonElement> Receive(ClientWebSocket socket, CancellationToken token)
    {
        using var message = new MemoryStream();
        var buffer = new byte[4096];
        WebSocketReceiveResult part;
        do
        {
            part = await socket.ReceiveAsync(new ArraySegment<byte>(buffer), token);
            Assert.Equal(WebSocketMessageType.Text, part.MessageType);
            message.Write(buffer, 0, part.Count);
        } while (!part.EndOfMessage);
        return JsonSerializer.Deserialize<JsonElement>(message.ToArray());
    }

    [Fact]
    public async Task ImageIsReturnedAsOriginalBytes()
    {
        using var f = new LiveFixture();
        var path = Path.Combine(f.Store.DirectoryPath, "image.png");
        byte[] image = [137, 80, 78, 71];
        File.WriteAllBytes(path, image);
        using var graphics = new GameGraphicsResolver(key => key == "club_42" ? path : null);
        using var server = new LocalApiServer(f.Timeline, f.Store, graphics);
        using var http = Start(server);
        var read = http.GetAsync("assets/club/42/logo");
        while (!read.IsCompleted) { graphics.Pump(); await Task.Delay(10); }
        using var response = await read;
        Assert.Equal("image/png", response.Content.Headers.ContentType?.MediaType);
        Assert.Equal(image, await response.Content.ReadAsByteArrayAsync());
    }

    private sealed class WindowsFactAttribute : FactAttribute
    {
        public WindowsFactAttribute()
        {
            if (!OperatingSystem.IsWindows()) Skip = "The distribution ships the win-x64 SQLite library only.";
        }
    }

    [WindowsFact]
    public async Task IndexedLibraryOnSupportedHost()
    {
        using var f = new LiveFixture(database: true);
        f.Timeline.Begin(1);
        f.Timeline.Append(LiveFixture.Raw(1));
        f.Timeline.MarkEnded(1);
        f.Store.StartDatabase();
        using var server = new LocalApiServer(f.Timeline, f.Store, f.Graphics);
        using var http = Start(server);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(20));
        while (f.Store.Database is null) await Task.Delay(50, timeout.Token);
        using var refresh = await http.PostAsync("library/refresh", null);
        var scan = (await refresh.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("scanId").GetInt64();
        while ((await Get(http, "library/status")).GetProperty("completedScanId").GetInt64() < scan)
            await Task.Delay(50, timeout.Token);
        var item = (await Get(http, "library/matches")).GetProperty("items")[0];
        var id = item.GetProperty("matchId").GetString()!;
        Assert.True((await Get(http, $"library/matches/{id}/preview")).TryGetProperty("h", out _));
        using var saved = await http.PostAsJsonAsync("library/preferences",
            new { favorites = new Dictionary<string, bool> { [id] = true }, viewed = new { } });
        Assert.True((await saved.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("ok").GetBoolean());
        Assert.Equal(HttpStatusCode.BadRequest, (await http.PostAsJsonAsync("library/preferences", new { })).StatusCode);
    }
}
