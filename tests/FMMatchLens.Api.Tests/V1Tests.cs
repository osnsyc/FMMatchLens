using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using FMMatchLens.Plugin.Api.V1;
using FMMatchLens.Plugin.Diagnostics;
using FMMatchLens.Plugin.Services;
using Xunit;

public sealed partial class V1Tests : IDisposable
{
    private readonly LiveFixture _f = new();
    private readonly LocalApiServer _server;
    private readonly HttpClient _http;
    private long _now = 100;

    public V1Tests()
    {
        _server = new LocalApiServer(_f.Timeline, _f.Store, _f.Graphics, options: new ApiOptions(Clock: () => _now));
        _http = ApiTestHost.Start(_server);
        _http.BaseAddress = new Uri(_http.BaseAddress!, "v1/");
    }

    public void Dispose()
    {
        _http.Dispose();
        _server.Dispose();
        _f.Dispose();
    }

    private async Task<JsonElement> Get(string path) => await _http.GetFromJsonAsync<JsonElement>(path);

    [Theory]
    [InlineData("/api/health")]
    [InlineData("/api/startup")]
    [InlineData("/api/match/current")]
    [InlineData("/api/match/frames")]
    [InlineData("/api/archives")]
    [InlineData("/api/library/status")]
    [InlineData("/api/assets/club/1/logo")]
    [InlineData("/ws")]
    public async Task RemovedLegacyRoutesReturnNotFound(string path)
    {
        Assert.Equal(HttpStatusCode.NotFound, (await _http.GetAsync(path)).StatusCode);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("null")]
    [InlineData("http://localhost:5173")]
    [InlineData("http://192.168.1.5:5173")]
    [InlineData("https://any-panel.example")]
    public async Task DiscoveryNeedsNoCredentialsOrOriginConfiguration(string? origin)
    {
        if (origin != null) _http.DefaultRequestHeaders.Add("Origin", origin);
        using var preflight = new HttpRequestMessage(HttpMethod.Options, "health");
        preflight.Headers.Add("Access-Control-Request-Method", "GET");
        using var options = await _http.SendAsync(preflight);
        Assert.Equal(HttpStatusCode.NoContent, options.StatusCode);
        Assert.Equal("*", options.Headers.GetValues("Access-Control-Allow-Origin").Single());
        using var response = await _http.GetAsync("health");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("*", response.Headers.GetValues("Access-Control-Allow-Origin").Single());
        var health = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("ok", health.GetProperty("status").GetString());
        var capabilities = await _http.GetFromJsonAsync<JsonElement>("capabilities");
        Assert.Equal("v1", capabilities.GetProperty("apiVersion").GetString());
        Assert.False(capabilities.TryGetProperty("pairing", out _));
        Assert.False(capabilities.TryGetProperty("scopes", out _));
        Assert.Equal(HttpStatusCode.NotFound, (await _http.PostAsJsonAsync("pair", new { code = "unused" })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await _http.DeleteAsync("pair")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await _http.GetAsync("../health")).StatusCode);
    }

    [Fact]
    public async Task StartupReportsDiagnosticsBeforeAMatchIsAvailable()
    {
        var startup = new StartupDiagnostics();
        startup.SetConfiguration(new("release", false, false, true, true), logModeValid: false);
        using var fixture = new LiveFixture(database: true);
        using var server = new LocalApiServer(fixture.Timeline, fixture.Store, fixture.Graphics, startup: startup);
        using var http = ApiTestHost.Start(server);

        using var response = await http.GetAsync("v1/startup");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.True(response.Headers.CacheControl?.NoStore);
        var snapshot = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("warning", snapshot.GetProperty("configuration").GetProperty("status").GetString());
        Assert.Equal("waitingForGame", snapshot.GetProperty("hook").GetProperty("reason").GetString());
        Assert.Equal("pending", snapshot.GetProperty("database").GetProperty("status").GetString());
        Assert.True(snapshot.GetProperty("settings").GetProperty("enableSqliteDatabase").GetBoolean());

        startup.SetHook(StartupStatus.Failed, StartupReason.UnsupportedGame);
        var blocked = await http.GetFromJsonAsync<JsonElement>("v1/startup");
        Assert.Equal("unsupportedGame", blocked.GetProperty("hook").GetProperty("reason").GetString());
        Assert.Equal("blocked", blocked.GetProperty("database").GetProperty("status").GetString());
        Assert.Equal("blocked", blocked.GetProperty("databaseDetails").GetProperty("open").GetProperty("status").GetString());

        Assert.Equal(HttpStatusCode.BadRequest, (await http.GetAsync("v1/startup?unexpected=value")).StatusCode);
        Assert.Equal(HttpStatusCode.MethodNotAllowed, (await http.PostAsJsonAsync("v1/startup", new { })).StatusCode);
    }

    [Fact]
    public async Task CompatibilityAndIndividualFallbackFlagsMatchDiscovery()
    {
        using var server = new LocalApiServer(_f.Timeline, _f.Store, _f.Graphics,
            options: new ApiOptions(WebSockets: false, Analysis: false, Catalog: false));
        using var http = ApiTestHost.Start(server);
        Assert.Equal(HttpStatusCode.NotFound, (await http.GetAsync("match/status")).StatusCode);
        var caps = await http.GetFromJsonAsync<JsonElement>("v1/capabilities");
        Assert.False(caps.TryGetProperty("legacy", out _));
        Assert.False(caps.GetProperty("webSocket").GetBoolean());
        Assert.False(caps.GetProperty("archives").GetBoolean());
        Assert.Empty(caps.GetProperty("topics").EnumerateArray());
        Assert.DoesNotContain("analysis", caps.GetProperty("profiles").EnumerateArray().Select(x => x.GetString()));
        Assert.Equal(HttpStatusCode.NotFound, (await http.GetAsync("v1/archives")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await http.GetAsync("v1/ws")).StatusCode);
        _f.Timeline.Begin(1);
        _f.Timeline.Append(LiveFixture.Raw(1));
        var path = $"v1/live/{_f.Timeline.Reads!.Current.Version.SessionId}/frames";
        Assert.Equal(HttpStatusCode.BadRequest, (await http.GetAsync(path + "?profile=analysis")).StatusCode);
        Assert.True((await http.GetAsync(path + "?profile=full")).IsSuccessStatusCode);
    }

    [Fact]
    public async Task ProtocolValidationIsIndependentOfAuthorization()
    {
        _http.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", "unused");
        Assert.Equal(HttpStatusCode.OK, (await _http.GetAsync("health")).StatusCode);
        using var invalid = await _http.GetAsync("health?unexpected=value");
        Assert.Equal(HttpStatusCode.BadRequest, invalid.StatusCode);
        Assert.Equal("application/problem+json", invalid.Content.Headers.ContentType!.MediaType);
        Assert.False(invalid.Headers.Contains("WWW-Authenticate"));
        Assert.Equal(HttpStatusCode.MethodNotAllowed, (await _http.PostAsJsonAsync("health", new { })).StatusCode);
    }
}
