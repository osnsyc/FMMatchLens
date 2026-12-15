using System.IO.Compression;
using System.Net;
using FMMatchLens.Plugin.Services;
using Xunit;

public sealed class ApiTransportTests
{
    private static void AssertPayload(byte[] expected, byte[] actual)
    {
        using var left = System.Text.Json.JsonDocument.Parse(expected);
        using var right = System.Text.Json.JsonDocument.Parse(actual);
        if (left.RootElement.TryGetProperty("items", out var items))
            Assert.Equal(items.GetRawText(), right.RootElement.GetProperty("items").GetRawText());
        else Assert.Equal(expected, actual);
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
        using var http = ApiTestHost.Start(server);
        var bytes = await http.GetByteArrayAsync("v1/live/" + f.Timeline.Reads!.Current.Version.SessionId + "/frames");
        http.DefaultRequestHeaders.Add("Accept-Encoding", header);
        using var small = await http.GetAsync("v1/health");
        Assert.Empty(small.Content.Headers.ContentEncoding);
        Assert.Equal((await small.Content.ReadAsByteArrayAsync()).LongLength, small.Content.Headers.ContentLength);
        using var response = await http.GetAsync("v1/live/" + f.Timeline.Reads!.Current.Version.SessionId + "/frames", HttpCompletionOption.ResponseHeadersRead);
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
            body = output.ToArray();
        }
        AssertPayload(bytes, body);
    }

    [Theory]
    [InlineData("v1/health", "gzip, identity;q=0", true, 200, true)]
    [InlineData("frames", "gzip, identity;q=0", true, 200, true)]
    [InlineData("v1/health", "gzip;q=0, identity;q=0, *;q=0", true, 406, false)]
    [InlineData("frames", "gzip;q=0, identity;q=0, *;q=0", true, 406, false)]
    [InlineData("v1/health", "*;q=0", true, 406, false)]
    [InlineData("v1/health", "*;q=0, identity;q=1", true, 200, false)]
    [InlineData("v1/health", "*;q=0, gzip;q=1", true, 200, true)]
    [InlineData("v1/health", "gzip, identity;q=0", false, 406, false)]
    public async Task ExplicitEncodingExclusionsAreRespected(
        string path, string header, bool compression, int status, bool compressed)
    {
        using var f = new LiveFixture();
        using var server = new LocalApiServer(f.Timeline, f.Store, f.Graphics, compression: compression);
        f.Timeline.Begin(1);
        for (int i = 1; i <= 20; ++i) f.Timeline.Append(LiveFixture.Raw(i, 22));
        using var http = ApiTestHost.Start(server);
        var expected = await http.GetByteArrayAsync(path == "frames" ? "v1/live/" + f.Timeline.Reads!.Current.Version.SessionId + "/frames" : path);
        http.DefaultRequestHeaders.Add("Accept-Encoding", header);
        using var response = await http.GetAsync(path == "frames" ? "v1/live/" + f.Timeline.Reads!.Current.Version.SessionId + "/frames" : path);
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
        AssertPayload(expected, body);
    }

}
