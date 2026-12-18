using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using FMMatchLens.Contracts;
using FMMatchLens.Plugin.Sdk;
using FMMatchLens.Plugin.Domain;
using FMMatchLens.Plugin.Services;
using Xunit;

public sealed class ArchiveMetadataTests
{
    [Fact]
    public async Task LiveScoutingPublishesWithoutANewFrameAndReusesResultsForTheArchive()
    {
        var requests = new List<(IReadOnlyDictionary<uint, int> Players,
            Action<Dictionary<uint, PlayerScouting>?> Complete)>();
        using var f = new LiveFixture(captureScouting: (indices, complete, prioritize) =>
        {
            Assert.True(prioritize);
            requests.Add((indices!, complete));
            return true;
        });
        f.Timeline.Begin(1);
        f.Timeline.Append(LiveFixture.Raw(1));
        var metadata = f.Timeline.GetMetadata()!;
        var starter = metadata.Players[0];
        var indices = new Dictionary<uint, int> { [42] = 200 };
        f.Timeline.SetMetadata(metadata.Home, metadata.Away, [starter], null, null, newScoutingIndices: indices);
        Assert.Equal(200, Assert.Single(Assert.Single(requests).Players).Value);

        var reads = f.Timeline.Reads!;
        var before = reads.Current.Version;
        var range = new PlayerAttributeRange(12, 16, true, true);
        const string transferRange = "40K\u00a0€ - 55K\u00a0€";
        const string wageRange = "€950\u00a0–\u00a0€1.2K p/w";
        requests[0].Complete(new()
        {
            [42] = new(new Dictionary<string, PlayerAttributeRange> { ["Passing"] = range }, transferRange, wageRange)
        });
        Assert.Equal("live", reads.Current.Version.State);
        Assert.Equal(before.FrameRevision, reads.Current.Version.FrameRevision);
        Assert.Equal(before.MetadataRevision + 1, reads.Current.Version.MetadataRevision);

        using var server = new LocalApiServer(f.Timeline, f.Store, f.Graphics);
        using var http = ApiTestHost.Start(server);
        var response = await http.GetFromJsonAsync<JsonElement>(
            $"v1/live/{before.SessionId}/metadata?include=roster,attributes");
        var livePlayer = response.GetProperty("metadata").GetProperty("players")[0];
        Assert.Equal(12, livePlayer.GetProperty("attributeRanges").GetProperty("Passing").GetProperty("min").GetInt32());
        Assert.Equal(transferRange, livePlayer.GetProperty("transferValueText").GetString());
        Assert.Equal(wageRange, livePlayer.GetProperty("weeklyWageText").GetString());
        var roster = await http.GetFromJsonAsync<JsonElement>($"v1/live/{before.SessionId}/metadata?include=roster");
        var rosterPlayer = roster.GetProperty("metadata").GetProperty("players")[0];
        Assert.False(rosterPlayer.TryGetProperty("transferValueText", out var value) && value.ValueKind != JsonValueKind.Null);
        Assert.False(rosterPlayer.TryGetProperty("weeklyWageText", out var wage) && wage.ValueKind != JsonValueKind.Null);

        var substitute = starter with { PlayerId = 43, Uid = 43, Slot = 1, Team = FMMatchLens.Plugin.Domain.TeamSide.Away };
        indices.Add(43, 201);
        f.Timeline.SetMetadata(metadata.Home, metadata.Away, [starter, substitute], null, null, newScoutingIndices: indices);
        Assert.Equal(range, f.Timeline.GetMetadata()!.Players[0].AttributeRanges!["Passing"]);
        Assert.Equal(transferRange, f.Timeline.GetMetadata()!.Players[0].TransferValueText);
        Assert.Equal(wageRange, f.Timeline.GetMetadata()!.Players[0].WeeklyWageText);
        Assert.Equal(2, requests.Count);
        Assert.Equal(201, Assert.Single(requests[1].Players).Value);
        Assert.True(requests[1].Players.ContainsKey(43));

        string? completedPath = null;
        f.Timeline.MarkEnded(1, indices, path => completedPath = path);
        Assert.Null(completedPath);
        Assert.Equal(2, requests.Count);

        f.Timeline.Begin(1);
        f.Timeline.Append(LiveFixture.Raw(1, 2));
        requests[1].Complete(new() { [43] = new(new Dictionary<string, PlayerAttributeRange>(), WeeklyWageText: "N/A") });
        Assert.All(reads.Current.Metadata!.Players, player =>
        {
            Assert.Null(player.AttributeRanges);
            Assert.Null(player.TransferValueText);
            Assert.Null(player.WeeklyWageText);
        });

        Assert.True(ArchiveReader.TryScan(Assert.IsType<string>(completedPath), 0, null, 1, 10, true,
            out var scan, strict: true));
        Assert.True(scan.Summary.Ended);
        Assert.Equal(metadata.MatchId, scan.Summary.MatchId);
        Assert.Equal(range, scan.Metadata!.Players[0].AttributeRanges!["Passing"]);
        Assert.Equal(transferRange, scan.Metadata.Players[0].TransferValueText);
        Assert.Equal(wageRange, scan.Metadata.Players[0].WeeklyWageText);
        Assert.Null(scan.Metadata.Players[1].AttributeRanges);
        Assert.Null(scan.Metadata.Players[1].TransferValueText);
        Assert.Equal("N/A", scan.Metadata.Players[1].WeeklyWageText);
        Assert.Equal(2, requests.Count);
    }

    [Fact]
    public void ArchiveRetainsLatePlayerAttributesAndMergesScoutingIntoReplayMetadata()
    {
        Action<Dictionary<uint, PlayerScouting>?>? finishScouting = null;
        using var _f = new LiveFixture(captureScouting: (indices, finish, prioritize) =>
        {
            Assert.False(prioritize);
            Assert.Equal(0x765432, indices![42]);
            Assert.Null(finishScouting);
            finishScouting = finish;
            return true;
        });
        _f.Timeline.Begin(1);
        _f.Timeline.Append(LiveFixture.Raw(1));
        var meta = _f.Timeline.GetMetadata()!;
        var exact = new PlayerAttributes(new Dictionary<string, int> { ["Passing"] = 72 },
            new Dictionary<string, int>(), new Dictionary<string, int>(), new Dictionary<string, int>(), null);
        var established = meta.Players[0] with
        {
            DisplayName = "Starter",
            ShirtNumber = 1,
            ShirtName = "Starter",
            Profile = new PlayerProfile(null, null, null, null, null, null, null,
                "2000-01-01", 1, 1, 1, 0, 0, 0, 0,
                SeasonStats: new PlayerSeasonStats(null, null, null, null, null, null, null, null)),
            Attributes = exact
        };
        _f.Timeline.SetMetadata(meta.Home, meta.Away, [established], null, null);
        var substitute = established with { PlayerId = 43, Uid = 43, Slot = 1, Team = FMMatchLens.Plugin.Domain.TeamSide.Away,
            DisplayName = "Substitute", ShirtNumber = 2, ShirtName = "Substitute", Attributes = null };
        _f.Timeline.SetMetadata(meta.Home, meta.Away, [established, substitute], null, null);
        _f.Timeline.Append(LiveFixture.Raw(2, 2));
        _f.Timeline.SetMetadata(meta.Home, meta.Away, [established, substitute with { Attributes = exact }], null, null);
        _f.Timeline.MarkEnded(1, new Dictionary<uint, int> { [42] = 0x765432 });
        Assert.Null(_f.Store.LastCompletedPath);
        var pending = Assert.Single(Directory.GetFiles(Path.Combine(_f.Store.DirectoryPath, ".pending"), "*.fmlens"));
        var prefix = File.ReadAllBytes(pending);

        var range = new PlayerAttributeRange(12, 16, true, true);
        var partial = new PlayerAttributeRange(null, null, true, false);
        Assert.NotNull(finishScouting);
        finishScouting(new()
        {
            [42] = new(new Dictionary<string, PlayerAttributeRange> { ["Passing"] = range, ["Marking"] = partial })
        });
        var path = Assert.IsType<string>(_f.Store.LastCompletedPath);
        Assert.False(File.Exists(pending));
        Assert.Equal(prefix, File.ReadAllBytes(path)[..prefix.Length]);
        Assert.True(FMMatchLens.Plugin.Services.ArchiveReader.TryScan(path, 0, null, 1, 10, true, out var scan, strict: true));
        Assert.True(scan.Summary.Ended);
        Assert.Equal(2, scan.Frames.Count);
        Assert.All(scan.MetadataTimeline.SelectMany(entry => entry.Players).Where(player => player.Uid == 42),
            player => Assert.Equal(partial, player.AttributeRanges!["Marking"]));
        Assert.Equal(range, scan.Metadata!.Players[0].AttributeRanges!["Passing"]);
        Assert.Equal(72, scan.Metadata.Players[0].Attributes!.Technical["Passing"]);
        Assert.Equal(72, scan.Metadata.Players[1].Attributes!.Technical["Passing"]);
        Assert.Null(scan.Metadata.Players[1].AttributeRanges);
    }

    [Fact]
    public void StartupSealsPendingArchivesAfterTheirFinalIndex()
    {
        using var f = new LiveFixture();
        f.Timeline.Begin(1);
        f.Timeline.Append(LiveFixture.Raw(1));
        var metadata = f.Timeline.GetMetadata()!;
        var frame = f.Timeline.GetCurrent()!;
        var pending = Path.Combine(f.Store.DirectoryPath, ".pending", "interrupted-scouting.fmlens");
        using (var writer = new ArchiveWriter(pending, "interrupted-scouting", metadata.StartedUnixMilliseconds,
                   ArchiveWriteOptions.Default))
        {
            writer.WriteMetadata(metadata with { MatchId = "interrupted-scouting" });
            writer.Append(frame with { MatchId = "interrupted-scouting" });
            writer.Complete(DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(), deferEndRecord: true);
        }
        var prefix = File.ReadAllBytes(pending);
        using (var interruptedTail = new FileStream(pending, FileMode.Append))
            interruptedTail.WriteByte(ArchiveWriter.PlayerScoutingRecord);

        f.Store.RecoverPendingCompletions();

        Assert.False(File.Exists(pending));
        var recovered = Assert.Single(MatchArchiveStore.EnumerateDirectory(f.Store.DirectoryPath));
        Assert.Equal(prefix, File.ReadAllBytes(recovered)[..prefix.Length]);
        Assert.True(ArchiveReader.TryScan(recovered, 0, null, 1, 10, true, out var scan, strict: true));
        Assert.True(scan.Summary.Ended);
        Assert.Single(scan.Frames);
    }
}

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
