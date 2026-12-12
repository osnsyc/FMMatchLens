using System.Diagnostics;
using System.IO.Compression;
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
    internal static HttpClient Start(LocalApiServer server)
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

    [Theory]
    [InlineData("br, gzip", true, true)]
    [InlineData("*;q=1, gzip;q=0", true, false)]
    [InlineData("gzip;q=0.1, identity;q=1", true, false)]
    [InlineData("*", true, true)]
    [InlineData("gzip", false, false)]
    public async Task LargeResponsesRoundTrip(string header, bool enabled, bool expected)
    {
        using var f = new LiveFixture();
        using var server = new LocalApiServer(f.Timeline, f.Store, f.Graphics, compression: enabled);
        f.Timeline.Begin(1);
        for (int i = 1; i <= 20; ++i) f.Timeline.Append(LiveFixture.Raw(i, 22));
        using var http = Start(server);
        var bytes = await http.GetByteArrayAsync("match/frames");
        http.DefaultRequestHeaders.Add("Accept-Encoding", header);
        using var small = await http.GetAsync("health");
        Assert.Empty(small.Content.Headers.ContentEncoding);
        Assert.Equal((await small.Content.ReadAsByteArrayAsync()).LongLength, small.Content.Headers.ContentLength);
        using var response = await http.GetAsync("match/frames", HttpCompletionOption.ResponseHeadersRead);
        Assert.Contains("Accept-Encoding", response.Headers.Vary);
        Assert.True(response.Headers.TransferEncodingChunked);
        Assert.Null(response.Content.Headers.ContentLength);
        Assert.Equal(expected, response.Content.Headers.ContentEncoding.Contains("gzip"));
        var body = await response.Content.ReadAsByteArrayAsync();
        if (expected)
        {
            Assert.True(body.Length < bytes.Length);
            using var gzip = new GZipStream(new MemoryStream(body), CompressionMode.Decompress);
            using var output = new MemoryStream();
            await gzip.CopyToAsync(output);
            log.WriteLine($"{bytes.Length} B -> {body.Length} B");
            body = output.ToArray();
        }
        Assert.Equal(bytes, body);
    }

    [Theory]
    [InlineData("health", "gzip, identity;q=0", true, 200, true)]
    [InlineData("match/frames", "gzip, identity;q=0", true, 200, true)]
    [InlineData("health", "gzip;q=0, identity;q=0, *;q=0", true, 406, false)]
    [InlineData("match/frames", "gzip;q=0, identity;q=0, *;q=0", true, 406, false)]
    [InlineData("health", "*;q=0", true, 406, false)]
    [InlineData("health", "*;q=0, identity;q=1", true, 200, false)]
    [InlineData("health", "*;q=0, gzip;q=1", true, 200, true)]
    [InlineData("health", "gzip, identity;q=0", false, 406, false)]
    public async Task ExplicitEncodingExclusionsAreRespected(
        string path, string header, bool compression, int status, bool compressed)
    {
        using var f = new LiveFixture();
        using var server = new LocalApiServer(f.Timeline, f.Store, f.Graphics, compression: compression);
        f.Timeline.Begin(1);
        for (int i = 1; i <= 20; ++i) f.Timeline.Append(LiveFixture.Raw(i, 22));
        using var http = Start(server);
        var expected = await http.GetByteArrayAsync(path);
        http.DefaultRequestHeaders.Add("Accept-Encoding", header);
        using var response = await http.GetAsync(path);
        Assert.Equal(status, (int)response.StatusCode);
        Assert.Equal(compressed, response.Content.Headers.ContentEncoding.Contains("gzip"));
        var body = await response.Content.ReadAsByteArrayAsync();
        if (status == 406)
        {
            Assert.Empty(body);
            return;
        }
        if (compressed)
        {
            using var gzip = new GZipStream(new MemoryStream(body), CompressionMode.Decompress);
            using var decoded = new MemoryStream();
            await gzip.CopyToAsync(decoded);
            body = decoded.ToArray();
        }
        Assert.Equal(expected, body);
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

    [Fact]
    public async Task SameTickReplacementAndNewSessionArePublished()
    {
        using var f = new LiveFixture();
        using var server = new LocalApiServer(f.Timeline, f.Store, f.Graphics);
        using var http = Start(server);
        using var ws = new ClientWebSocket();
        ws.Options.Proxy = null;
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(7));
        await ws.ConnectAsync(new Uri($"ws://127.0.0.1:{http.BaseAddress!.Port}/ws"), timeout.Token);
        await Receive(ws, timeout.Token);
        f.Timeline.Begin(1);
        var raw = LiveFixture.Raw(10);
        f.Timeline.Append(raw);
        var first = (await Receive(ws, timeout.Token)).GetProperty("payload");
        raw.Sequence++;
        raw.FinishedByFlags = true;
        f.Timeline.Append(raw);
        var final = (await Receive(ws, timeout.Token)).GetProperty("payload");
        Assert.Equal(raw.Sequence, final.GetProperty("sequence").GetInt64());
        f.Timeline.MarkEnded(1);
        f.Timeline.Begin(1);
        f.Timeline.Append(LiveFixture.Raw(10));
        var next = (await Receive(ws, timeout.Token)).GetProperty("payload");
        Assert.NotEqual(first.GetProperty("matchId").GetString(), next.GetProperty("matchId").GetString());
    }

    internal static async Task<JsonElement> Receive(ClientWebSocket socket, CancellationToken token)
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
