using System.Net;
using FMMatchLens.Contracts;
using FMMatchLens.Plugin.Api.V1;
using FMMatchLens.Plugin.Diagnostics;
using FMMatchLens.Plugin.Queries;

namespace FMMatchLens.Plugin.Services;

internal sealed class LocalApiServer : IDisposable
{
    public const int DefaultPort = ProjectMetadata.ApiPort;
    private readonly ApiServer _api;
    private readonly Action<string>? _info;
    private readonly Action<string>? _warning;
    private readonly SemaphoreSlim _requests = new(16, 16);
    private HttpListener? _listener;
    private CancellationTokenSource? _cancellation;

    public LocalApiServer(RealtimeMatchTimeline timeline, MatchArchiveStore archives, GameGraphicsResolver graphicsAssets,
        Action<string>? info = null, Action<string>? warning = null, bool compression = true,
        ApiOptions? options = null, MatchQueryService? queries = null, StartupDiagnostics? startup = null)
    {
        options ??= new();
        _api = new ApiServer(options, compression,
            queries ?? new MatchQueryService(timeline.Reads!, LensAvailability.Ready, options.Clock), archives, graphicsAssets, startup);
        _info = info;
        _warning = warning;
    }

    public void Start(int port = DefaultPort)
    {
        if (_listener != null) return;
        _cancellation = new();
        _listener = new();
        _listener.Prefixes.Add($"http://127.0.0.1:{port}/");
        _listener.Start();
        var token = _cancellation.Token;
        _ = Task.Run(() => ListenAsync(token), token);
        _info?.Invoke($"API v1 listening on http://127.0.0.1:{port}/api/v1/.");
    }

    public void Stop()
    {
        _cancellation?.Cancel();
        try { _listener?.Stop(); _listener?.Close(); }
        catch (HttpListenerException) { }
        _listener = null;
        _cancellation?.Dispose();
        _cancellation = null;
        _api.Dispose();
    }
    public void Dispose() => Stop();

    private async Task ListenAsync(CancellationToken token)
    {
        while (!token.IsCancellationRequested && _listener != null)
        {
            HttpListenerContext context;
            try { context = await _listener.GetContextAsync().ConfigureAwait(false); }
            catch when (token.IsCancellationRequested) { break; }
            catch (Exception ex) { _warning?.Invoke($"HTTP listener error: {ex.Message}"); continue; }
            if (!_requests.Wait(0))
            {
                await _api.HandleAsync(context, token, overloaded: true);
                continue;
            }
            _ = Task.Run(async () =>
            {
                try { await _api.HandleAsync(context, token); }
                finally { _requests.Release(); }
            });
        }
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
}
