using System.Net;
using System.Net.WebSockets;
using System.Text.Json;
using FMMatchLens.Contracts;
using FMMatchLens.Plugin.Queries;

namespace FMMatchLens.Plugin.Api.V1;

internal sealed partial class ApiServer
{
    private string[] Topics => _catalog == null ? LiveTopics : LiveTopics.Append("libraryChanged").ToArray();
    private static readonly string[] LiveTopics = { "lifecycle", "summary", "motion", "statistics", "metadataChanged", "tacticsChanged", "historyAvailable", "events", "initialFrame" };
    private readonly SemaphoreSlim _connections = new(16, 16);

    private async Task Upgrade(HttpListenerContext c, CancellationToken stop)
    {
        if (!_connections.Wait(0)) throw new ApiFault(503, "socket_limit");
        WebSocket socket;
        try { socket = (await c.AcceptWebSocketAsync(null)).WebSocket; }
        catch { _connections.Release(); throw; }
        // Established sockets have their own quota. Never occupy an HTTP worker while a viewer is idle.
        _ = RunSocket(socket, stop);
    }

    private async Task RunSocket(WebSocket socket, CancellationToken stop)
    {
        using var life = CancellationTokenSource.CreateLinkedTokenSource(stop);
        Task? reader = null;
        try
        {
            using var handshake = CancellationTokenSource.CreateLinkedTokenSource(life.Token);
            handshake.CancelAfter(5000);
            var hello = await Receive(socket, handshake.Token);
            if (hello.GetProperty("type").GetString() != "subscribe") throw new ApiFault(400, "subscribe_required");
            var topics = hello.GetProperty("topics").EnumerateArray().Select(t => t.GetString() ?? "").ToHashSet();
            if (topics.Count == 0 || topics.Any(t => !Topics.Contains(t))) throw new ApiFault(400, "invalid_topic");
            int hz = hello.TryGetProperty("maxRateHz", out var rate) ? rate.GetInt32() : 4;
            if (hz is < 1 or > 20) throw new ApiFault(400, "invalid_rate");

            long lastPong = Environment.TickCount64;
            async Task Listen()
            {
                try
                {
                    while (!life.IsCancellationRequested)
                    {
                        var input = await Receive(socket, life.Token);
                        if (input.GetProperty("type").GetString() != "pong") break;
                        Interlocked.Exchange(ref lastPong, Environment.TickCount64);
                    }
                }
                finally { life.Cancel(); }
            }
            reader = Listen();
            using var tick = new PeriodicTimer(TimeSpan.FromMilliseconds(1000d / hz));
            var nextPing = lastPong + 15_000;
            MatchView? prior = null;
            long sequence = 0;
            int eventOffset = 0;
            var library = _catalog?.Notification;
            var filter = new FrozenEventFilter(null);
            // State topics have one implicit slot: the newest immutable head.
            // The session event log supplies a bounded reader instead of a per-client copy of the timeline.
            do
            {
                var now = Environment.TickCount64;
                if (now - Interlocked.Read(ref lastPong) > 30_000) break;
                if (now >= nextPing)
                {
                    await SendMessage(socket, new { type = "ping" }, life.Token);
                    nextPing = now + 15_000;
                }
                var view = _queries.Current;
                bool welcome = prior == null || prior.Status.SessionId != view.Status.SessionId;
                var nextLibrary = topics.Contains("libraryChanged") ? _catalog?.Notification : library;
                if (!welcome && ReferenceEquals(view, prior) && nextLibrary == library) continue;
                var readToken = welcome ? Freeze(ref view) : null;
                var status = view.Status;
                var versions = prior?.Status;
                var changed = new List<string>();
                if (welcome || status.State != versions?.State || status.Availability != versions?.Availability) changed.Add("lifecycle");
                if (welcome || status.MetadataRevision != versions?.MetadataRevision) changed.Add("metadataChanged");
                if (welcome || status.TacticsRevision != versions?.TacticsRevision) changed.Add("tacticsChanged");
                if (welcome || status.FrameRevision != versions?.FrameRevision)
                    changed.AddRange(new[] { "historyAvailable", "summary", "motion", "statistics" });
                if (welcome || status.EventSequence != versions?.EventSequence) changed.Add("events");
                if (welcome || nextLibrary != library) changed.Add("libraryChanged");
                library = nextLibrary;
                changed.RemoveAll(topic => !topics.Contains(topic));
                prior = view;
                if (!welcome && changed.Count == 0) continue;

                var events = new List<MatchEventNotification>();
                if (!welcome && topics.Contains("events") && view.Head.Session is { } session)
                {
                    if (status.EventSequence - eventOffset > 1024)
                    {
                        await SendMessage(socket, new { type = "resyncRequired", reason = "event_gap", through = status }, life.Token);
                        break;
                    }
                    while (eventOffset < status.EventSequence)
                        events.Add(view.Events.Project(session.Id, session.Events[eventOffset++], filter)!);
                }
                eventOffset = view.Head.Version.EventSequence;
                var message = new
                {
                    type = welcome ? "welcome" : "state", sequence = ++sequence, changed,
                    live = Pointer(view, readToken), events,
                    initialFrame = welcome && topics.Contains("initialFrame") ? view.Head.Frame?.ToWireFrame() : null,
                    motion = changed.Contains("motion") ? view.Motion : null,
                    statistics = changed.Contains("statistics") ? view.Project(LensCapabilities.Statistics, FrozenSelection.All).Statistics : null
                };
                await SendMessage(socket, message, life.Token);
            } while (await tick.WaitForNextTickAsync(life.Token));
        }
        catch (Exception ex)
        {
            if (!life.IsCancellationRequested && socket.State == WebSocketState.Open)
            {
                var code = ex is ApiFault fault ? fault.Code : "invalid_message";
                try { await SendMessage(socket, new { type = "error", code }, stop); }
                catch { /* Peer already disconnected. */ }
            }
        }
        finally
        {
            try
            {
                using var closing = new CancellationTokenSource(500);
                if (socket.State is WebSocketState.Open or WebSocketState.CloseReceived)
                    await socket.CloseOutputAsync(WebSocketCloseStatus.NormalClosure, "closed", closing.Token);
            }
            catch { }
            life.Cancel();
            socket.Dispose();
            _connections.Release();
            if (reader != null) try { await reader; } catch { }
        }
    }

    private static async Task<JsonElement> Receive(WebSocket socket, CancellationToken ct)
    {
        var buffer = new byte[4096];
        int used = 0;
        while (true)
        {
            if (used == buffer.Length) throw new ApiFault(413, "message_too_large");
            var part = await socket.ReceiveAsync(buffer.AsMemory(used), ct);
            if (part.MessageType != WebSocketMessageType.Text) throw new ApiFault(400, "text_required");
            used += part.Count;
            if (part.EndOfMessage) return JsonSerializer.Deserialize<JsonElement>(buffer.AsSpan(0, used));
        }
    }

    private static async Task SendMessage(WebSocket socket, object message, CancellationToken ct)
    {
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(ct);
        deadline.CancelAfter(5000);
        var bytes = JsonSerializer.SerializeToUtf8Bytes(message, Json);
        bool overflow = bytes.Length > 2 * 1024 * 1024;
        if (overflow) bytes = JsonSerializer.SerializeToUtf8Bytes(new { type = "resyncRequired", reason = "message_size" });
        await socket.SendAsync(bytes.AsMemory(), WebSocketMessageType.Text, true, deadline.Token);
        if (overflow) throw new ApiFault(413, "message_too_large");
    }
}
