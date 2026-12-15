using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using FMMatchLens.Plugin.Services;
using Xunit;

public sealed partial class V1Tests
{
    [Fact]
    public async Task FileRefreshIsExplicitScopedAndTrackable()
    {
        var state = await Get("library/status");
        Assert.False(state.GetProperty("indexed").GetBoolean());
        Assert.Equal("0", state.GetProperty("requestedScanId").GetString());
        Assert.Equal((HttpStatusCode)428, (await _http.PatchAsJsonAsync("library/preferences", new { })).StatusCode);
        using var timeout = new CancellationTokenSource(5000);
        using var socket = await Connect(timeout.Token);
        await ApiTestHost.Receive(socket, timeout.Token);
        var response = await _http.PostAsync("library/refresh", null);
        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);
        var id = (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("scanId").GetString();
        var change = await ApiTestHost.Receive(socket, timeout.Token);
        Assert.Contains("libraryChanged", change.GetProperty("changed").EnumerateArray().Select(x => x.GetString()));
        while ((await Get("library/status")).GetProperty("completedScanId").GetString() != id)
            await Task.Delay(10, timeout.Token);
        Assert.DoesNotContain("diagnostics", (await Get("library/status")).GetRawText());
    }

    private sealed class WindowsFactAttribute : FactAttribute
    {
        public WindowsFactAttribute()
        {
            if (!OperatingSystem.IsWindows()) Skip = "The distribution ships the win-x64 SQLite library only.";
        }
    }

    [WindowsFact]
    public async Task IndexPreservesIdentityAndRejectsLostUpdates()
    {
        using var f = new LiveFixture(true);
        f.Timeline.Begin(1);
        var raw = LiveFixture.Raw(1, 2);
        raw.MomentumEvents[0] = new(0, 1, 1, 1, [new(2, 3)], FMMatchLens.Plugin.Domain.TeamSide.Home,
            0, -10011, 1, -10012, 1, 0, 1, 1);
        raw.MomentumEventCount = 1;
        Assert.True(f.Timeline.Append(raw));
        f.Timeline.MarkEnded(1);
        using var server = new LocalApiServer(f.Timeline, f.Store, f.Graphics, options: new());
        using var http = ApiTestHost.Start(server);
        http.BaseAddress = new Uri(http.BaseAddress!, "v1/");
        const string first = "a", second = "b";
        var original = (await http.GetFromJsonAsync<JsonElement>("archives")).GetProperty("items")[0].GetProperty("id").GetString();
        f.Store.StartDatabase();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(20));
        while (f.Store.Database == null) await Task.Delay(20, timeout.Token);
        var scan = await http.PostAsync("library/refresh", null);
        var scanId = (await scan.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("scanId").GetString();
        while ((await http.GetFromJsonAsync<JsonElement>("library/status")).GetProperty("completedScanId").GetString() != scanId)
            await Task.Delay(20, timeout.Token);
        var page = await http.GetFromJsonAsync<JsonElement>("archives");
        var item = page.GetProperty("items")[0];
        Assert.Equal(original, item.GetProperty("id").GetString());
        Assert.NotNull(item.GetProperty("databaseRef").GetString());
        var events = (await http.GetFromJsonAsync<JsonElement>($"archives/{original}/events")).GetProperty("items");
        var firstEvent = events[0].GetProperty("event");
        Assert.Equal("-10011", firstEvent.GetProperty("playerId").GetString());
        Assert.Equal("-10012", firstEvent.GetProperty("receiverPlayerId").GetString());
        Assert.True((await http.GetAsync($"archives/{original}/preview")).IsSuccessStatusCode);
        Task<HttpResponseMessage> Write(string key, bool favorite)
        {
            var request = new HttpRequestMessage(HttpMethod.Patch, "library/preferences");
            request.Headers.Add("If-Match", page.GetProperty("preferenceRevision").GetRawText());
            request.Headers.Add("Idempotency-Key", key);
            request.Content = JsonContent.Create(new { changes = new[] {
                new { id = original, favorite, viewed = "200" },
                new { id = item.GetProperty("databaseRef").GetString(), favorite, viewed = "150" } } });
            return http.SendAsync(request);
        }
        var results = await Task.WhenAll(Write(first, true), Write(second, true));
        Assert.Single(results, x => x.StatusCode == HttpStatusCode.PreconditionFailed);
        var winner = results[0].IsSuccessStatusCode ? first : second;
        Assert.Equal(HttpStatusCode.OK, (await Write(winner, true)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await Write(winner, false)).StatusCode);
        var saved = (await http.GetFromJsonAsync<JsonElement>("archives?scope=favorites")).GetProperty("items")[0];
        Assert.Equal("200", saved.GetProperty("lastViewedAt").GetString());
    }
}
