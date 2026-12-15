using System.Net;
using FMMatchLens.Contracts;
using FMMatchLens.Plugin.Sdk;
using Xunit;

public sealed partial class V1Tests
{
    [Fact]
    public async Task SealedFilesHaveIndependentIdentitiesAndSdkMatchesHttp()
    {
        _f.Timeline.Begin(1);
        _f.Timeline.Append(LiveFixture.Raw(1));
        Assert.Empty((await Get("archives")).GetProperty("items").EnumerateArray());
        _f.Timeline.MarkEnded(1);
        string path = _f.Store.LastCompletedPath!;
        var copy = Directory.CreateDirectory(Path.Combine(_f.Store.DirectoryPath, "second"));
        File.Copy(path, Path.Combine(copy.FullName, Path.GetFileName(path)));
        var page = await Get("archives?include=counts,facets&pageSize=1");
        Assert.DoesNotContain(_f.Store.DirectoryPath, page.GetRawText());
        Assert.Equal(2, page.GetProperty("pageCount").GetInt32());
        var id = page.GetProperty("items")[0].GetProperty("id").GetString()!;
        var file = $"archives/{id}/file";
        Assert.Equal(HttpStatusCode.OK, (await _http.GetAsync(file)).StatusCode);
        using var provider = new LensProvider(_f.Timeline.Reads!, automatic: false, catalog: _f.Store.Catalog);
        IArchiveReader sdk = provider;
        Assert.True(provider.Capabilities.HasFlag(LensCapabilities.Archives));
        var items = (await sdk.ListArchivesAsync(new())).Items;
        Assert.Equal(2, items.Select(x => x.Id).Distinct().Count());
        Assert.Equal(id, items[0].Id);
        Assert.Equal(HttpStatusCode.Conflict, (await _http.GetAsync($"archives/{items[0].LegacyRef}/preview")).StatusCode);
        var preview = await Get($"archives/{id}/preview");
        Assert.Equal((await sdk.ReadArchivePreviewAsync(id)).Home!.Xg, preview.GetProperty("home").GetProperty("xg").GetDouble());
        Assert.Equal((await sdk.ReadArchiveEventsAsync(id)).Items.Count,
            (await Get($"archives/{id}/events")).GetProperty("items").GetArrayLength());
        Assert.Equal(HttpStatusCode.BadRequest, (await _http.GetAsync("archives?pageSize=201")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await _http.GetAsync("assets/club/1/portrait")).StatusCode);
        Assert.Equal(File.ReadAllBytes(path), await _http.GetByteArrayAsync(file));
    }
}

public sealed partial class V1Tests
{
    [Fact]
    public async Task AssetReadIsPrivateAndConditional()
    {
        var path = Path.Combine(_f.Store.DirectoryPath, "image.png");
        File.WriteAllBytes(path, [137, 80, 78, 71]);
        using var graphics = new FMMatchLens.Plugin.Services.GameGraphicsResolver(key => key == "club_42" ? path : null);
        using var server = new FMMatchLens.Plugin.Services.LocalApiServer(_f.Timeline, _f.Store, graphics,
            options: new());
        using var http = ApiTestHost.Start(server);
        var request = http.GetAsync("v1/assets/club/42/logo");
        while (!request.IsCompleted) { graphics.Pump(); await Task.Delay(5); }
        using var result = await request;
        Assert.True(result.Headers.CacheControl?.Private);
        Assert.Equal(File.ReadAllBytes(path), await result.Content.ReadAsByteArrayAsync());
        http.DefaultRequestHeaders.IfNoneMatch.Add(result.Headers.ETag!);
        Assert.Equal(HttpStatusCode.NotModified, (await http.GetAsync("v1/assets/club/42/logo")).StatusCode);
    }
}
