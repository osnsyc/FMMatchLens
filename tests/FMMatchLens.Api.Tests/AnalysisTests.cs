using System.Text.Json;
using System.Text.Json.Nodes;
using Xunit;
using FMMatchLens.Plugin.Api.V1;

public sealed partial class V1Tests
{
    [Fact]
    public void CrossLanguageDeltaVector()
    {
        var vector = JsonNode.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "analysis-v1.json")))!;
        var encoder = new AnalysisEncoder();
        encoder.Encode(vector["before"]!, 1);
        var actual = JsonSerializer.SerializeToNode(encoder.Encode(vector["after"]!, 2), ApiServer.Json);
        Assert.True(JsonNode.DeepEquals(vector["delta"], actual));
    }

    [Fact]
    public async Task EveryAnalysisPageReconstructsFullWireFrames()
    {
        _f.Timeline.Begin(1);
        for (int tick = 1; tick <= 12; ++tick)
        {
            var raw = LiveFixture.Raw(tick, tick < 8 ? 22 : 21);
            raw.Players[0] = raw.Players[0] with { Goals = tick / 6, Rating = tick * 0.4f, X = tick };
            raw.LegacyFormation = tick == 1;
            raw.MomentumCount = (byte)(tick % 2);
            raw.Momentum[0] = new(tick, tick, tick, 0);
            _f.Timeline.Append(raw);
        }
        var path = $"live/{_f.Timeline.Reads!.Current.Version.SessionId}/frames?";
        var full = (await Get(path + "profile=full")).GetProperty("items");
        int index = 0;
        var url = path + "profile=analysis&limit=4";
        do
        {
            var page = await Get(url);
            JsonNode? prior = null;
            foreach (var row in page.GetProperty("items").EnumerateArray())
            {
                var frame = row.GetProperty("frame");
                if (frame.TryGetProperty("patch", out var delta))
                {
                    Assert.NotNull(prior);
                    foreach (var entry in delta.EnumerateArray())
                    {
                        var keys = entry[0].EnumerateArray().ToArray();
                        var parent = prior;
                        foreach (var key in keys.SkipLast(1))
                            parent = (key.ValueKind == JsonValueKind.Number ? parent[key.GetInt32()] : parent[key.GetString()!])!;
                        var value = entry.GetArrayLength() == 1 ? null : JsonNode.Parse(entry[1].GetRawText());
                        if (keys[^1].ValueKind == JsonValueKind.Number) parent[keys[^1].GetInt32()] = value;
                        else if (entry.GetArrayLength() == 1) parent.AsObject().Remove(keys[^1].GetString()!);
                        else parent[keys[^1].GetString()!] = value;
                    }
                }
                else prior = JsonNode.Parse(frame.GetRawText());
                Assert.True(JsonNode.DeepEquals(JsonNode.Parse(full[index++].GetProperty("frame").GetRawText()), prior));
            }
            if (!page.GetProperty("hasMore").GetBoolean()) break;
            url = path + "profile=analysis&limit=4&cursor=" + page.GetProperty("nextCursor").GetString();
        } while (true);
        Assert.Equal(full.GetArrayLength(), index);
    }
}
