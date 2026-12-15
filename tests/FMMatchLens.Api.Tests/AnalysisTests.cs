using System.Text.Json;
using System.Text.Json.Nodes;
using FMMatchLens.Plugin.Api.V1;
using FMMatchLens.Plugin.Domain;
using Xunit;

public sealed partial class V1Tests
{
    [Fact]
    public async Task AnalysisUsesLegacyPageLocalTacticsAndRatingDeltas()
    {
        _f.Timeline.Begin(1);
        var team = new TacticalTeamData("complete", null, null, null, null, []);
        var tactics = new TacticalSnapshot(1, 1000, team, team) { Revision = 7 };
        var research = JsonSerializer.Deserialize<RatingResearchPlayerData>(
            """{"stats":{},"ratingEventsRaw":["AQID"]}""", ApiServer.Json)!;
        for (int tick = 1; tick <= 12; ++tick)
        {
            var raw = LiveFixture.Raw(tick, tick < 8 ? 22 : 21);
            raw.Tactics = tactics;
            raw.Players[0] = raw.Players[0] with { Goals = tick / 6, Rating = tick * 0.4f, X = tick,
                RatingResearch = research };
            Assert.True(_f.Timeline.Append(raw));
        }
        var path = $"live/{_f.Timeline.Reads!.Current.Version.SessionId}/frames?";
        var url = path + "profile=analysis&limit=4";
        int index = 0;
        string? resume = null;
        do
        {
            var page = await Get(url);
            var rows = page.GetProperty("items").EnumerateArray().ToArray();
            var frames = _f.Timeline.Reads!.Current.Session!.Frames;
            var expected = Enumerable.Range(index, 4).Select(i => frames[i].Frame.ToWireFrame(i == index ? null : frames[i - 1].Frame)).ToArray();
            for (int i = 0; i < rows.Length; ++i)
            {
                var frame = rows[i].GetProperty("frame");
                Assert.False(frame.TryGetProperty("patch", out _));
                Assert.True(JsonNode.DeepEquals(JsonSerializer.SerializeToNode(expected[i], ApiServer.Json),
                    JsonNode.Parse(frame.GetRawText())));
                Assert.Equal(i == 0 ? 0 : 1, frame.GetProperty("players")[0].GetProperty("ratingInputs")
                    .GetProperty("ratingEventsCommonLength").GetInt32());
                if (i == 0) Assert.Equal(JsonValueKind.Object, frame.GetProperty("tactics").ValueKind);
                else if (expected[i].TacticsUnchangedFrom != null)
                    Assert.True(frame.TryGetProperty("tacticsUnchangedFrom", out _));
            }
            index += rows.Length;
            if (resume == null) resume = page.GetProperty("resumeCursor").GetString();
            if (!page.GetProperty("hasMore").GetBoolean()) break;
            url = path + "profile=analysis&limit=4&cursor=" + page.GetProperty("nextCursor").GetString();
        } while (true);
        Assert.Equal(12, index);
        foreach (var query in new[] { "after=" + resume, "fromTick=5&toTick=10&stride=2" })
        {
            var first = (await Get(path + "profile=analysis&limit=4&" + query)).GetProperty("items")[0].GetProperty("frame");
            Assert.Equal(JsonValueKind.Object, first.GetProperty("tactics").ValueKind);
            Assert.Equal(0, first.GetProperty("players")[0].GetProperty("ratingInputs").GetProperty("ratingEventsCommonLength").GetInt32());
        }
    }
}
