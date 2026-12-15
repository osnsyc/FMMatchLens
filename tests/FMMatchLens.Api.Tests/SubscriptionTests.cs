using System.Net.WebSockets;
using System.Text.Json;
using Xunit;

public sealed partial class V1Tests
{
    private async Task<ClientWebSocket> Connect(CancellationToken stop)
    {
        var socket = new ClientWebSocket();
        socket.Options.Proxy = null;
        await socket.ConnectAsync(new Uri($"ws://127.0.0.1:{_http.BaseAddress!.Port}/api/v1/ws"), stop);
        var hello = JsonSerializer.SerializeToUtf8Bytes(new
        {
            type = "subscribe", topics = new[] { "lifecycle", "summary", "motion", "metadataChanged", "events", "libraryChanged", "initialFrame" },
            maxRateHz = 10
        });
        await socket.SendAsync(hello.AsMemory(), WebSocketMessageType.Text, true, stop);
        return socket;
    }

    [Fact]
    public async Task SubscriptionsNeedNoCredentialsAndOtherClientsKeepUp()
    {
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        var ct = deadline.Token;
        _f.Timeline.Begin(1);
        _f.Timeline.Append(LiveFixture.Raw(7));
        using var slow = await Connect(ct);
        using var fast = await Connect(ct);
        var hello = await ApiTestHost.Receive(fast, ct);
        Assert.Equal("welcome", hello.GetProperty("type").GetString());
        Assert.Equal(7, hello.GetProperty("initialFrame").GetProperty("tick").GetInt32());
        var meta = _f.Timeline.GetMetadata()!;
        _f.Timeline.SetMetadata(meta.Home, meta.Away, meta.Players, null, null, stageName: "Final");
        var paused = await ApiTestHost.Receive(fast, ct);
        Assert.Contains("metadataChanged", paused.GetProperty("changed").EnumerateArray().Select(x => x.GetString()));
        var frame = LiveFixture.Raw(7);
        frame.Sequence++;
        frame.FinishedByFlags = true;
        _f.Timeline.Append(frame);
        _f.Timeline.MarkEnded(1);
        var last = (await ApiTestHost.Receive(fast, ct)).GetProperty("live");
        if (last.GetProperty("state").GetString() != "ended") last = (await ApiTestHost.Receive(fast, ct)).GetProperty("live");
        Assert.Equal("ended", last.GetProperty("state").GetString());
        Assert.Equal("2", last.GetProperty("head").GetProperty("frameRevision").GetString());
        using var reconnected = await Connect(ct);
        Assert.Equal(last.GetProperty("revision").GetString(),
            (await ApiTestHost.Receive(reconnected, ct)).GetProperty("live").GetProperty("revision").GetString());
    }
}
