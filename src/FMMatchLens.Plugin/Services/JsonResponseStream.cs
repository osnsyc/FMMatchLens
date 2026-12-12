using System.IO.Compression;
using System.Net;
using System.Net.Http.Headers;

namespace FMMatchLens.Plugin.Services;

/// <summary>Keep only the first 4 KiB to decide framing and compression, then stream directly.</summary>
internal sealed class JsonResponseStream : Stream
{
    private readonly byte[] _prefix = new byte[4096];
    private readonly HttpListenerResponse _response;
    private readonly bool _chunked;
    private readonly bool _gzip;
    private readonly bool _identity;
    private int _count;
    private Stream? _body;

    public JsonResponseStream(HttpListenerContext context, bool compression)
    {
        _response = context.Response;
        _response.ContentType = "application/json; charset=utf-8";
        _response.Headers["Vary"] = "Accept-Encoding";
        _chunked = context.Request.ProtocolVersion >= HttpVersion.Version11;
        var encoding = Negotiate(context.Request.Headers["Accept-Encoding"]);
        _gzip = compression && encoding.Gzip;
        _identity = encoding.Identity;
    }

    internal bool IsAcceptable => _gzip || _identity;

    internal static bool AcceptsGzip(string? header) => Negotiate(header).Gzip;

    private static (bool Gzip, bool Identity) Negotiate(string? header)
    {
        double? wildcard = null, gzip = null, identity = null;
        foreach (var part in (header ?? "").Split(','))
        {
            if (!StringWithQualityHeaderValue.TryParse(part.Trim(), out var encoding)) continue;
            var q = encoding.Quality ?? 1;
            switch (encoding.Value.ToLowerInvariant())
            {
                case "*": wildcard = q; break;
                case "gzip": gzip = q; break;
                case "identity": identity = q; break;
            }
        }
        var quality = gzip ?? wildcard ?? 0;
        var acceptsIdentity = (identity ?? (wildcard == 0 ? 0 : 1)) > 0;
        return (quality > 0 && quality >= (identity ?? 0), acceptsIdentity);
    }

    public override async ValueTask WriteAsync(ReadOnlyMemory<byte> data, CancellationToken token = default)
    {
        token.ThrowIfCancellationRequested();
        if (!IsAcceptable) return;
        if (_body is null)
        {
            if (_identity && data.Length <= _prefix.Length - _count)
            {
                data.CopyTo(_prefix.AsMemory(_count));
                _count += data.Length;
                return;
            }
            if (_chunked) _response.SendChunked = true;
            else _response.KeepAlive = false;
            _body = _response.OutputStream;
            if (_gzip)
            {
                _response.Headers["Content-Encoding"] = "gzip";
                _body = new GZipStream(_body, CompressionLevel.Fastest, leaveOpen: true);
            }
            if (_count != 0) await _body.WriteAsync(_prefix.AsMemory(0, _count), token).ConfigureAwait(false);
        }
        await _body.WriteAsync(data, token).ConfigureAwait(false);
    }

    public async Task CompleteAsync(CancellationToken token)
    {
        if (!IsAcceptable)
        {
            _response.StatusCode = 406;
            _response.ContentLength64 = 0;
            _response.Close();
            return;
        }
        if (_body is null)
        {
            _response.ContentLength64 = _count;
            await _response.OutputStream.WriteAsync(_prefix.AsMemory(0, _count), token).ConfigureAwait(false);
        }
        else if (_body is GZipStream gzip)
        {
            await gzip.DisposeAsync().ConfigureAwait(false);
        }
        _response.Close();
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing && _body is GZipStream gzip) gzip.Dispose();
        base.Dispose(disposing);
    }

    public override Task WriteAsync(byte[] buffer, int offset, int count, CancellationToken token) =>
        WriteAsync(buffer.AsMemory(offset, count), token).AsTask();
    public override Task FlushAsync(CancellationToken token) => _body?.FlushAsync(token) ?? Task.CompletedTask;
    public override void Flush() => _body?.Flush();
    public override bool CanRead => false;
    public override bool CanSeek => false;
    public override bool CanWrite => true;
    public override long Length => throw new NotSupportedException();
    public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }
    public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    public override int Read(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
    public override void SetLength(long value) => throw new NotSupportedException();
}
