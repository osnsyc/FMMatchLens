using System.Net;
using System.Text.Json;
using System.Text.Json.Serialization;
using FMMatchLens.Contracts;
using FMMatchLens.Plugin.Diagnostics;
using FMMatchLens.Plugin.Services;
using FMMatchLens.Plugin.Queries;

namespace FMMatchLens.Plugin.Api.V1;

internal sealed partial class ApiServer : IDisposable
{
    private const int MaxFrames = 720;
    internal static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        Converters = { new JsonStringEnumConverter(JsonNamingPolicy.CamelCase), new Signed64(), new Unsigned64() }
    };
    private readonly ApiOptions _options;
    private readonly bool _compression;
    private readonly ArchiveCatalog? _catalog;
    private readonly GameGraphicsResolver _graphics;
    private readonly MatchArchiveStore _store;
    private readonly StartupDiagnostics? _startup;
    private long Now => _options.Clock?.Invoke() ?? Environment.TickCount64;

    public ApiServer(ApiOptions options, bool compression, MatchQueryService queries, MatchArchiveStore store, GameGraphicsResolver graphics, StartupDiagnostics? startup)
    {
        _queries = queries;
        _graphics = graphics;
        _store = store;
        _startup = startup;
        _catalog = options.Catalog ? store.Catalog : null;
        _options = options;
        _compression = compression;
    }

    public void Dispose() { }

    private object Capabilities() => new
    {
        apiVersion = "v1",
        archives = _catalog != null, assets = true, gzip = _compression, maxRequests = 16, live = true, profiles = _options.Analysis ? new[] { "full", "motion", "analysis" } : new[] { "full", "motion" },
        modules = new[] { "summary", "motion", "statistics", "metadata", "ratings", "momentum", "tactics" },
        webSocket = _options.WebSockets, topics = _options.WebSockets ? Topics : Array.Empty<string>(),
        pageBytes = _options.PageBytes, maxFrames = MaxFrames, maxEvents = 1000,
        historyFormats = new[] { "fmlens" }
    };

    private StartupSnapshot ReadStartup()
    {
        if (_startup is null) throw new ApiFault(404, "not_found");

        var snapshot = _startup.Snapshot;
        var database = _store.DatabaseStartupStatus;
        var details = _store.DatabaseStartupDetails;
        if (database.Reason == StartupReason.RequiresHook && snapshot.Hook.Status == StartupStatus.Failed)
        {
            database = new(StartupStatus.Blocked, StartupReason.RequiresHook);
            details = details?.ToDictionary(pair => pair.Key, pair => pair.Value.Status == StartupStatus.Pending
                ? new StartupCheck(StartupStatus.Blocked, StartupReason.RequiresHook) : pair.Value);
        }

        return snapshot with { Database = database, DatabaseDetails = details };
    }

    private static string[] Methods(string[] route) => route switch
    {
        ["health"] or ["capabilities"] or ["startup"] or ["ws"] => new[] { "GET" },
        ["library", "status"] => new[] { "GET" },
        ["library", "refresh"] => new[] { "POST" },
        ["library", "preferences"] => new[] { "PATCH" },
        ["archives"] or ["archives", _, "preview" or "events" or "file"] or
        ["assets", _, _, _] => new[] { "GET" },
        ["live"] or ["live", _, "snapshot" or "metadata" or "frames" or "events" or "history"] or
        ["live", _, "events", "updates"] or ["live", _, "parts", _] => new[] { "GET" },
        _ => throw new ApiFault(404, "not_found")
    };

    public async Task HandleAsync(HttpListenerContext c, CancellationToken stop, bool overloaded = false)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(stop);
        timeout.CancelAfter(TimeSpan.FromSeconds(30));
        var ct = timeout.Token;
        try
        {
            c.Response.Headers["Cache-Control"] = "no-store";
            c.Response.Headers["X-Content-Type-Options"] = "nosniff";
            AddCorsHeaders(c.Response);
            if (overloaded) throw new ApiFault(503, "busy");
            var request = c.Request;
            var path = request.Url!.AbsolutePath;
            if (!path.StartsWith("/api/v1/", StringComparison.Ordinal) || path.Contains('%'))
                throw new ApiFault(404, "not_found");
            var route = path[8..].Split('/');
            var methods = Methods(route);
            var allowed = string.Join(", ", methods) + ", OPTIONS";
            c.Response.Headers["Access-Control-Allow-Methods"] = allowed;
            var method = request.HttpMethod;
            if (method == "OPTIONS")
            {
                var preflight = request.Headers["Access-Control-Request-Method"];
                if (preflight != null && !methods.Contains(preflight)) throw new ApiFault(405, "method_not_allowed");
                Empty(c, 204);
                return;
            }
            if (!methods.Contains(method))
            {
                c.Response.Headers["Allow"] = allowed;
                throw new ApiFault(405, "method_not_allowed");
            }
            if (method == "GET" && request.HasEntityBody) throw new ApiFault(400, "unexpected_body");
            if (route is ["health"] or ["capabilities"] or ["startup"]) Only(c);
            switch (route)
            {
                case ["health"]:
                    await Send(c, new { status = "ok", apiVersion = "v1" }, ct);
                    return;
                case ["startup"]:
                    await Send(c, ReadStartup(), ct);
                    return;
                case ["capabilities"]:
                    await Send(c, Capabilities(), ct);
                    return;
            }
            if (route is ["ws"])
            {
                Only(c);
                if (!_options.WebSockets) throw new ApiFault(404, "not_found");
                if (!request.IsWebSocketRequest) throw new ApiFault(400, "upgrade_required");
                await Upgrade(c, stop);
                return;
            }
            if (route[0] == "library")
            {
                await Library(c, route[1], ct);
                return;
            }
            if (route[0] == "assets") await Asset(c, route, ct);
            else if (route[0] == "archives") await Archives(c, route, ct);
            else await Live(c, route, ct);
        }
        catch (Exception failure)
        {
            if (stop.IsCancellationRequested || failure is IOException or HttpListenerException or ObjectDisposedException)
            {
                c.Response.Abort();
                return;
            }
            var fault = failure switch
            {
                ApiFault e => e,
                LensReadException { Failure: ReadFailure.SessionChanged or ReadFailure.NoSession } => new(409, "session_changed"),
                LensReadException { Failure: ReadFailure.ArchiveNotFound } => new(404, "archive_not_found"),
                LensReadException { Failure: ReadFailure.AmbiguousArchive } => new(409, "ambiguous_archive"),
                LensReadException { Failure: ReadFailure.CursorExpired } => new(410, "cursor_expired"),
                LensReadException { Failure: ReadFailure.InvalidCursor } => new(400, "invalid_cursor"),
                LensReadException or OperationCanceledException => new(503, "unavailable"),
                JsonException or ArgumentException or FormatException or OverflowException => new(400, "invalid_request"),
                _ => new ApiFault(500, "internal_error")
            };
            try
            {
                c.Response.StatusCode = fault.Status;
                if (fault.Status is 429 or 503) c.Response.Headers["Retry-After"] = fault.Status == 429 ? "60" : "1";
                await Send(c, new { type = "urn:fmmatchlens:" + fault.Code, title = fault.Code, status = fault.Status,
                    code = fault.Code, traceId = Guid.NewGuid().ToString("N") }, stop, problem: true);
            }
            catch { c.Response.Abort(); }
        }
    }

    private static void AddCorsHeaders(HttpListenerResponse response)
    {
        response.Headers["Access-Control-Allow-Origin"] = "*";
        response.Headers["Access-Control-Allow-Headers"] = "Content-Type, If-None-Match, If-Match, Idempotency-Key";
        response.Headers["Access-Control-Expose-Headers"] = "ETag, Retry-After, X-Archive-File-Name, Content-Disposition, X-FMMatchLens-Through, X-FMMatchLens-Resume, X-FMMatchLens-Frame-Count, X-FMMatchLens-Frame-Revision";
        response.Headers["Access-Control-Max-Age"] = "300";
    }

    private static void Only(HttpListenerContext c, params string[] allowed)
    {
        var query = c.Request.QueryString;
        foreach (string? key in query)
            if (key == null || !allowed.Contains(key) || query.GetValues(key)?.Length != 1)
                throw new ApiFault(400, "invalid_query");
    }

    private static async Task<JsonElement> Body(HttpListenerContext c, int maximum, CancellationToken ct)
    {
        var request = c.Request;
        if (!string.Equals(request.ContentType?.Split(';')[0].Trim(), "application/json", StringComparison.OrdinalIgnoreCase))
            throw new ApiFault(415, "json_required");
        if (request.ContentLength64 > maximum) throw new ApiFault(413, "body_too_large");
        using var bytes = new MemoryStream();
        var buffer = new byte[Math.Min(8192, maximum)];
        int read;
        while ((read = await request.InputStream.ReadAsync(buffer, ct)) > 0)
        {
            if (bytes.Length + read > maximum) throw new ApiFault(413, "body_too_large");
            bytes.Write(buffer, 0, read);
        }
        var data = JsonSerializer.Deserialize<JsonElement>(bytes.GetBuffer().AsSpan(0, (int)bytes.Length));
        if (data.ValueKind != JsonValueKind.Object) throw new ApiFault(400, "object_required");
        return data;
    }

    private static void Empty(HttpListenerContext c, int status)
    {
        c.Response.StatusCode = status;
        c.Response.ContentLength64 = 0;
        c.Response.Close();
    }

    private async Task Send(HttpListenerContext c, object? value, CancellationToken ct, bool problem = false)
    {
        using var stream = new JsonResponseStream(c, _compression);
        c.Response.Headers["Vary"] = "Accept-Encoding";
        if (problem) c.Response.ContentType = "application/problem+json";
        await JsonSerializer.SerializeAsync(stream, value, value?.GetType() ?? typeof(object), Json, ct);
        await stream.CompleteAsync(ct);
    }
}
