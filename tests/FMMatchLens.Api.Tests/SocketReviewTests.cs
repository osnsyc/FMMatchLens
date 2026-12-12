using System.Net;
using System.Net.WebSockets;
using System.Text;
using Xunit;

public sealed partial class V1Tests
{
    [Fact]
    public async Task IdleSocketsUseTheirOwnQuotaAndLeaveHttpAvailable()
    {
        using var stop = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        var sockets = new List<ClientWebSocket>();
        try
        {
            for (int i = 0; i < 16; ++i)
            {
                var socket = await Connect(stop.Token);
                sockets.Add(socket);
                Assert.Equal("welcome", (await LegacyTests.Receive(socket, stop.Token)).GetProperty("type").GetString());
            }
            Assert.Equal(HttpStatusCode.OK, (await _http.GetAsync("health", stop.Token)).StatusCode);
            using var extra = new ClientWebSocket();
            extra.Options.Proxy = null;
            await Assert.ThrowsAsync<WebSocketException>(() => extra.ConnectAsync(
                new Uri($"ws://127.0.0.1:{_http.BaseAddress!.Port}/api/v1/ws"), stop.Token));
            Assert.Equal(HttpStatusCode.OK, (await _http.GetAsync("health", stop.Token)).StatusCode);
        }
        finally { foreach (var socket in sockets) socket.Dispose(); }
    }

    [Theory]
    [InlineData("{\"type\":\"pong\"}", "subscribe_required")]
    [InlineData("{\"type\":\"subscribe\",\"topics\":[\"unknown\"]}", "invalid_topic")]
    [InlineData("{\"type\":\"subscribe\",\"topics\":[\"summary\"],\"maxRateHz\":0}", "invalid_rate")]
    public async Task SubscriptionValidationRemainsWithoutAuthentication(string hello, string code)
    {
        using var stop = new CancellationTokenSource(TimeSpan.FromSeconds(5));
        using var socket = new ClientWebSocket();
        socket.Options.Proxy = null;
        await socket.ConnectAsync(new Uri($"ws://127.0.0.1:{_http.BaseAddress!.Port}/api/v1/ws"), stop.Token);
        await socket.SendAsync(Encoding.UTF8.GetBytes(hello).AsMemory(), WebSocketMessageType.Text, true, stop.Token);
        Assert.Equal(code, (await LegacyTests.Receive(socket, stop.Token)).GetProperty("code").GetString());
    }
}
