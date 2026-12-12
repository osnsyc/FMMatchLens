using FMMatchLens.Plugin.Persistence;
using FMMatchLens.Plugin.Persistence.Queries;
using FMMatchLens.Plugin.Diagnostics;
using FMMatchLens.Plugin.Domain;
using System.Net;
using FMMatchLens.Plugin.Api.V1;
using FMMatchLens.Plugin.Queries;
using FMMatchLens.Contracts;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace FMMatchLens.Plugin.Services;

internal sealed class LocalApiServer : IDisposable
{
    public const int DefaultPort = ProjectMetadata.ApiPort;

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        WriteIndented = false,
        Converters = { new JsonStringEnumConverter(JsonNamingPolicy.CamelCase) }
    };

    private readonly RealtimeMatchTimeline _timeline;
    private readonly MatchArchiveStore _archives;
    private readonly GameGraphicsResolver _graphicsAssets;
    private readonly WebSocketHub _webSockets;
    private readonly Action<string>? _info;
    private readonly Action<string>? _warning;
    private readonly SemaphoreSlim _requests = new(16, 16);
    private readonly bool _compression;
    private readonly ApiOptions? _options;
    private readonly MatchQueryService? _queries;
    private ApiServer? _v1;
    private HttpListener? _listener;
    private CancellationTokenSource? _cancellation;
    private Timer? _realtimePublishTimer;
    private RealtimeTickFrame? _lastPublishedRealtimeFrame;
    private int _isPublishingRealtime;

    public LocalApiServer(
        RealtimeMatchTimeline timeline,
        MatchArchiveStore archives,
        GameGraphicsResolver graphicsAssets,
        Action<string>? info = null,
        Action<string>? warning = null,
        bool compression = true, ApiOptions? v1 = null, MatchQueryService? queries = null)
    {
        _timeline = timeline;
        _compression = compression;
        _options = v1;
        _queries = queries;
        _archives = archives;
        _graphicsAssets = graphicsAssets;
        _info = info;
        _warning = warning;
        _webSockets = new WebSocketHub(warning);
    }

    public void Start(int port = DefaultPort)
    {
        if (_listener is not null)
        {
            return;
        }

        _cancellation = new CancellationTokenSource();
        _listener = new HttpListener();
        _listener.Prefixes.Add($"http://127.0.0.1:{port}/");
        _listener.Start();
        if (_options != null) _v1 = new ApiServer(_options, _compression,
            _queries ?? new MatchQueryService(_timeline.Reads!, LensAvailability.Ready, _options.Clock), _archives, _graphicsAssets);
        var token = _cancellation.Token;
        _lastPublishedRealtimeFrame = null;
        _realtimePublishTimer = new Timer(
            _ => PublishLatestRealtimeFrame(),
            null,
            TimeSpan.FromMilliseconds(250),
            TimeSpan.FromMilliseconds(250));

        _ = Task.Run(() => ListenAsync(token), token);
        _info?.Invoke($"Local API listening on http://127.0.0.1:{port}/.");
    }

    public void Stop()
    {
        _realtimePublishTimer?.Dispose();
        _realtimePublishTimer = null;
        _cancellation?.Cancel();
        _v1?.Dispose();

        try
        {
            _listener?.Stop();
            _listener?.Close();
        }
        catch
        {
            // Listener shutdown can race with pending requests.
        }

        _listener = null;
        _webSockets.Dispose();
        _cancellation?.Dispose();
        _cancellation = null;
        _info?.Invoke("Local API stopped.");
    }

    public void Dispose()
    {
        Stop();
    }

    private async Task ListenAsync(CancellationToken cancellationToken)
    {
        while (!cancellationToken.IsCancellationRequested && _listener is not null)
        {
            HttpListenerContext context;
            try
            {
                context = await _listener.GetContextAsync().ConfigureAwait(false);
            }
            catch when (cancellationToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                _warning?.Invoke($"HTTP listener error: {ex.Message}");
                continue;
            }

            if (!_requests.Wait(0))
            {
                if (IsV1(context))
                {
                    await _v1!.HandleAsync(context, cancellationToken, overloaded: true);
                    continue;
                }
                try
                {
                    AddCorsHeaders(context.Response);
                    context.Response.StatusCode = 503;
                    context.Response.Headers["Retry-After"] = "1";
                    context.Response.ContentLength64 = 0;
                    context.Response.Close();
                }
                catch (Exception ex) when (ex is IOException or HttpListenerException or ObjectDisposedException) { }
                continue;
            }
            _ = Task.Run(() => HandleAsync(context, cancellationToken));
        }
    }

    private bool IsV1(HttpListenerContext context) => _v1 != null &&
        (!_v1.AllowLegacy || context.Request.Url?.AbsolutePath.StartsWith("/api/v1/", StringComparison.Ordinal) == true);

    private async Task HandleAsync(HttpListenerContext context, CancellationToken cancellationToken)
    {
        try
        {
            if (IsV1(context))
            {
                await _v1!.HandleAsync(context, cancellationToken).ConfigureAwait(false);
                return;
            }
            AddCorsHeaders(context.Response);

            if (context.Request.HttpMethod == "OPTIONS")
            {
                context.Response.StatusCode = 204;
                context.Response.Close();
                return;
            }

            if (context.Request.IsWebSocketRequest && context.Request.Url?.AbsolutePath == "/ws")
            {
                var webSocketContext = await context.AcceptWebSocketAsync(null).ConfigureAwait(false);
                await _webSockets.AddAsync(
                    webSocketContext.WebSocket,
                    () => _timeline.GetCurrentWireFrame(),
                    cancellationToken).ConfigureAwait(false);
                return;
            }

            var path = context.Request.Url?.AbsolutePath ?? "/";

            if (path.StartsWith("/api/library/", StringComparison.Ordinal))
            {
                await HandleLibraryRequestAsync(context, path, cancellationToken).ConfigureAwait(false);
                return;
            }

            if (path.StartsWith("/api/assets/", StringComparison.Ordinal))
            {
                await HandleAssetRequestAsync(context, path, cancellationToken).ConfigureAwait(false);
                return;
            }

            if (path.StartsWith("/api/archives/", StringComparison.Ordinal))
            {
                await HandleArchiveRequestAsync(context, path, cancellationToken).ConfigureAwait(false);
                return;
            }

            switch (path)
            {
                case "/api/health":
                    var health = _timeline.GetStatus();
                    await WriteJsonAsync(context, new
                    {
                        status = health.Status,
                        name = ProjectMetadata.Name,
                        pluginVersion = ProjectMetadata.Version,
                        game = ProjectMetadata.GameName,
                        gameVersion = ProjectMetadata.GameVersion,
                        projectUrl = ProjectMetadata.ProjectUrl,
                        authorBlogUrl = ProjectMetadata.AuthorBlogUrl,
                        koFiUrl = ProjectMetadata.KoFiUrl,
                        inMatch = health.MatchId is not null && health.Status == "live",
                        tick = health.LastTick < 0 ? (int?)null : health.LastTick,
                        frameCount = health.FrameCount,
                        webSocketConnections = _webSockets.ConnectionCount
                    }, cancellationToken).ConfigureAwait(false);
                    break;
                case "/api/match/current":
                    await WriteJsonAsync(context, _timeline.GetCurrentWireFrame(), cancellationToken).ConfigureAwait(false);
                    break;
                case "/api/match/meta":
                    await WriteJsonAsync(context, _timeline.GetMetadata(), cancellationToken).ConfigureAwait(false);
                    break;
                case "/api/match/status":
                    await WriteJsonAsync(context, _timeline.GetStatus(), cancellationToken).ConfigureAwait(false);
                    break;
                case "/api/match/momentum/events":
                    await WriteJsonAsync(
                        context,
                        _timeline.GetMomentumEventSnapshot(),
                        cancellationToken).ConfigureAwait(false);
                    break;
                case "/api/match/momentum/updates":
                    var momentumQuery = context.Request.QueryString;
                    var afterUpdateSequence = TryParseQueryLong(momentumQuery["after"]) ?? 0;
                    var momentumLimit = ParseQueryInt(momentumQuery["limit"], 2_400);
                    await WriteJsonAsync(
                        context,
                        _timeline.GetMomentumEventUpdates(afterUpdateSequence, momentumLimit),
                        cancellationToken).ConfigureAwait(false);
                    break;
                case "/api/match/frames":
                    var query = context.Request.QueryString;
                    var fromTick = ParseQueryInt(query["fromTick"], 0);
                    var toTick = TryParseQueryInt(query["toTick"]);
                    var stride = ParseQueryInt(query["stride"], 1);
                    var limit = ParseQueryInt(query["limit"], 2_400);
                    await WriteJsonAsync(
                        context,
                        _timeline.GetFrames(fromTick, toTick, stride, limit),
                        cancellationToken).ConfigureAwait(false);
                    break;
                case "/api/archives":
                    var archiveQuery = context.Request.QueryString;
                    await WriteJsonAsync(
                        context,
                        _archives.List(
                            ParseQueryInt(archiveQuery["page"], 0),
                            ParseQueryInt(archiveQuery["pageSize"], 5)),
                        cancellationToken).ConfigureAwait(false);
                    break;
                default:
                    context.Response.StatusCode = 404;
                    await WriteTextAsync(context.Response, "Not found", cancellationToken).ConfigureAwait(false);
                    break;
            }
        }
        catch (Exception ex)
        {
            if (!cancellationToken.IsCancellationRequested) _warning?.Invoke($"HTTP request failed: {ex.Message}");
            try
            {
                context.Response.StatusCode = 500;
                await WriteTextAsync(context.Response, "Internal server error", cancellationToken).ConfigureAwait(false);
            }
            catch (Exception failure) when (failure is IOException or HttpListenerException or InvalidOperationException or OperationCanceledException)
            {
                context.Response.Abort();
            }
        }
        finally
        {
            _requests.Release();
        }
    }

    private async Task HandleAssetRequestAsync(HttpListenerContext context, string path, CancellationToken cancellationToken)
    {
        if (context.Request.HttpMethod != "GET")
        {
            context.Response.StatusCode = 405;
            await WriteTextAsync(context.Response, "Method not allowed", cancellationToken).ConfigureAwait(false);
            return;
        }

        var segments = path.Split('/', StringSplitOptions.RemoveEmptyEntries);
        if (segments.Length < 5
            || segments[0] != "api"
            || segments[1] != "assets"
            || !uint.TryParse(segments[3], out var uid))
        {
            context.Response.StatusCode = 404;
            await WriteTextAsync(context.Response, "Asset not found", cancellationToken).ConfigureAwait(false);
            return;
        }

        var entityType = Uri.UnescapeDataString(segments[2]);
        var imageType = string.Join('/', segments.Skip(4).Select(Uri.UnescapeDataString));
        var assetPath = await _graphicsAssets.ResolveAsync(entityType, uid, imageType, cancellationToken).ConfigureAwait(false);
        if (assetPath is null)
        {
            context.Response.StatusCode = 404;
            await WriteTextAsync(context.Response, "Asset not found", cancellationToken).ConfigureAwait(false);
            return;
        }

        await WriteAssetAsync(context.Response, assetPath, cancellationToken).ConfigureAwait(false);
    }

    internal static async Task WriteAssetAsync(
        HttpListenerResponse response,
        string assetPath,
        CancellationToken cancellationToken)
    {
        await using var stream = new FileStream(assetPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
        response.ContentType = Path.GetExtension(assetPath).ToLowerInvariant() switch
        {
            ".png" => "image/png",
            ".jpg" or ".jpeg" => "image/jpeg",
            ".webp" => "image/webp",
            ".gif" => "image/gif",
            ".bmp" => "image/bmp",
            _ => "application/octet-stream"
        };
        response.Headers["Cache-Control"] = response.Headers["ETag"] == null ? "no-cache" : "private, max-age=60";
        response.ContentLength64 = stream.Length;
        await stream.CopyToAsync(response.OutputStream, cancellationToken).ConfigureAwait(false);
        response.Close();
    }

    private async Task HandleLibraryRequestAsync(HttpListenerContext context, string path, CancellationToken cancellationToken)
    {
        var database = _archives.Database;
        if (path == "/api/library/status" && context.Request.HttpMethod == "GET")
        {
            await WriteJsonAsync(context, _archives.DatabaseStatus, cancellationToken).ConfigureAwait(false);
            return;
        }
        if (database is null)
        {
            context.Response.StatusCode = 503;
            await WriteJsonAsync(context, new { error = "database_disabled" }, cancellationToken).ConfigureAwait(false);
            return;
        }
        var request = context.Request;
        if (path == "/api/library/matches" && request.HttpMethod == "GET")
        {
            var q = request.QueryString;
            var uid = uint.TryParse(q["competitionUid"], out var parsedUid) ? (uint?)parsedUid : null;
            var query = new LibraryQuery(q["season"] ?? "all", q["saveId"] ?? "all", q["scope"] ?? "all", uid,
                (q["search"] ?? "")[..Math.Min(q["search"]?.Length ?? 0, 512)], q["from"] ?? "", q["to"] ?? "",
                q["sort"] ?? "matchDate", q["desc"] != "false", ParseQueryInt(q["page"], 0), ParseQueryInt(q["pageSize"], 50));
            await WriteJsonAsync(context, database.Query(query), cancellationToken).ConfigureAwait(false);
            return;
        }
        if (path == "/api/library/refresh" && request.HttpMethod == "POST")
        {
            var scanId = database.RequestScan();
            await WriteJsonAsync(context, new { scanId }, cancellationToken).ConfigureAwait(false);
            return;
        }
        if (path == "/api/library/preferences" && request.HttpMethod == "POST")
        {
            // Bound both fixed and chunked request bodies before deserializing.
            using var buffer = new MemoryStream();
            var chunk = new byte[8192];
            int read;
            while ((read = await request.InputStream.ReadAsync(chunk, cancellationToken).ConfigureAwait(false)) > 0)
            {
                if (buffer.Length + read > 4 * 1024 * 1024)
                {
                    context.Response.StatusCode = 413;
                    await WriteJsonAsync(context, new { error = "preferences_too_large" }, cancellationToken).ConfigureAwait(false);
                    return;
                }
                buffer.Write(chunk, 0, read);
            }
            try
            {
                var prefs = JsonSerializer.Deserialize<LibraryPreferences>(buffer.ToArray(), ArchiveDatabase.Json);
                if (prefs?.Favorites is null || prefs.Viewed is null) throw new JsonException("Missing preferences.");
                database.SavePreferences(prefs);
            }
            catch (JsonException)
            {
                context.Response.StatusCode = 400;
                await WriteJsonAsync(context, new { error = "invalid_preferences" }, cancellationToken).ConfigureAwait(false);
                return;
            }
            await WriteJsonAsync(context, new { ok = true }, cancellationToken).ConfigureAwait(false);
            return;
        }
        var segments = path.Split('/', StringSplitOptions.RemoveEmptyEntries);
        if (segments.Length == 5 && segments[2] == "matches" && segments[4] == "preview" && request.HttpMethod == "GET")
        {
            var preview = database.Preview(Uri.UnescapeDataString(segments[3]));
            if (preview is null) context.Response.StatusCode = 404;
            await WriteJsonAsync(context, preview, cancellationToken).ConfigureAwait(false);
            return;
        }
        context.Response.StatusCode = 404;
        await WriteJsonAsync(context, new { error = "not_found" }, cancellationToken).ConfigureAwait(false);
    }

    private async Task HandleArchiveRequestAsync(HttpListenerContext context, string path, CancellationToken cancellationToken)
    {
        var segments = path.Split('/', StringSplitOptions.RemoveEmptyEntries);
        if (segments.Length != 4 || segments[0] != "api" || segments[1] != "archives" ||
            (segments[3] != "preview" && segments[3] != "file"))
        {
            context.Response.StatusCode = 404;
            await WriteTextAsync(context.Response, "Not found", cancellationToken).ConfigureAwait(false);
            return;
        }

        var matchId = Uri.UnescapeDataString(segments[2]);
        if (segments[3] == "file")
        {
            if (context.Request.HttpMethod != "GET")
            {
                context.Response.StatusCode = 405;
                await WriteTextAsync(context.Response, "Method not allowed", cancellationToken).ConfigureAwait(false);
                return;
            }
            await using var archive = _archives.OpenArchiveFile(matchId);
            if (archive is null)
            {
                context.Response.StatusCode = 404;
                await WriteTextAsync(context.Response, "Archive not found", cancellationToken).ConfigureAwait(false);
                return;
            }
            var response = context.Response;
            response.ContentType = "application/octet-stream";
            response.Headers["Cache-Control"] = "no-store";
            response.Headers["X-Archive-File-Name"] = Uri.EscapeDataString(Path.GetFileName(archive.Name));
            response.Headers["Access-Control-Expose-Headers"] = "X-Archive-File-Name";
            var length = archive.Length;
            response.ContentLength64 = length;
            await CopyArchiveBytesAsync(archive, response.OutputStream, length, cancellationToken).ConfigureAwait(false);
            response.Close();
            return;
        }
        if (context.Request.HttpMethod != "GET")
        {
            context.Response.StatusCode = 405;
            await WriteTextAsync(context.Response, "Method not allowed", cancellationToken).ConfigureAwait(false);
            return;
        }
        if (!_archives.TryReadPreview(matchId, out var preview))
        {
            context.Response.StatusCode = 404;
            await WriteTextAsync(context.Response, "Archive not found", cancellationToken).ConfigureAwait(false);
            return;
        }
        await WriteJsonAsync(context, preview, cancellationToken).ConfigureAwait(false);
    }

    internal static async Task CopyArchiveBytesAsync(Stream archive, Stream output, long length, CancellationToken cancellationToken)
    {
        // Freeze the response length even if a live archive appends another chunk.
        var buffer = new byte[64 * 1024];
        while (length > 0)
        {
            var count = await archive.ReadAsync(buffer.AsMemory(0, (int)Math.Min(buffer.Length, length)), cancellationToken).ConfigureAwait(false);
            if (count == 0) throw new EndOfStreamException("Archive was truncated during transfer.");
            await output.WriteAsync(buffer.AsMemory(0, count), cancellationToken).ConfigureAwait(false);
            length -= count;
        }
    }

    private void PublishLatestRealtimeFrame()
    {
        if (Interlocked.Exchange(ref _isPublishingRealtime, 1) == 1)
        {
            return;
        }

        _ = PublishLatestRealtimeFrameAsync();
    }

    private async Task PublishLatestRealtimeFrameAsync()
    {
        try
        {
            var frame = _timeline.GetCurrent();
            if (frame is not null && !ReferenceEquals(frame, _lastPublishedRealtimeFrame))
            {
                if (_lastPublishedRealtimeFrame?.MatchId != frame.MatchId)
                {
                    _lastPublishedRealtimeFrame = null;
                }
                var wireFrame = RealtimeMatchTimeline.ToWireFrame(frame, _lastPublishedRealtimeFrame);
                _lastPublishedRealtimeFrame = frame;
                await _webSockets.BroadcastAsync("realtime_tick", wireFrame, CancellationToken.None).ConfigureAwait(false);
            }
        }
        finally
        {
            Interlocked.Exchange(ref _isPublishingRealtime, 0);
        }
    }

    private static int ParseQueryInt(string? value, int fallback)
    {
        return int.TryParse(value, out var parsed) ? parsed : fallback;
    }

    private static long? TryParseQueryLong(string? value) =>
        long.TryParse(value, out var parsed) ? parsed : null;

    private static int? TryParseQueryInt(string? value)
    {
        return int.TryParse(value, out var parsed) ? parsed : null;
    }

    private static void AddCorsHeaders(HttpListenerResponse response)
    {
        response.Headers["Access-Control-Allow-Origin"] = "*";
        response.Headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
        response.Headers["Access-Control-Allow-Headers"] = "Content-Type";
    }

    private async Task WriteJsonAsync(HttpListenerContext context, object? value, CancellationToken token)
    {
        using var output = new JsonResponseStream(context, _compression);
        try
        {
            if (!output.IsAcceptable)
            {
                await output.CompleteAsync(token).ConfigureAwait(false);
                return;
            }
            await JsonSerializer.SerializeAsync(output, value, value?.GetType() ?? typeof(object), JsonOptions, token)
                .ConfigureAwait(false);
            await output.CompleteAsync(token).ConfigureAwait(false);
        }
        catch
        {
            // Never append an error document to a partial response.
            context.Response.Abort();
            throw;
        }
    }

    private static async Task WriteTextAsync(HttpListenerResponse response, string text, CancellationToken cancellationToken)
    {
        var bytes = Encoding.UTF8.GetBytes(text);
        response.ContentLength64 = bytes.Length;
        await response.OutputStream.WriteAsync(bytes, cancellationToken).ConfigureAwait(false);
        response.Close();
    }
}
