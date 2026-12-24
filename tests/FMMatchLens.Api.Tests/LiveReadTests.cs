using System.Text.Json;
using FMMatchLens.Plugin.Api.V1;
using FMMatchLens.Plugin.Domain;
using FMMatchLens.Plugin.Memory;
using FMMatchLens.Plugin.Queries;
using FMMatchLens.Plugin.Services;
using Xunit;

public sealed class LiveReadTests
{
    [Fact]
    public void MatchProgressReplacesLegacyPeriodInLiveJson()
    {
        using var f = new LiveFixture();
        var timeline = f.Timeline;
        timeline.Begin(1);
        var raw = LiveFixture.Raw(1);
        raw.MatchPeriod = 0;
        raw.ExecutedStage = 1;
        Assert.True(timeline.Append(raw));
        var frame = timeline.GetCurrent()!;
        var status = MatchView.ToStatus(timeline.Reads!.Current.Version, FMMatchLens.Contracts.LensAvailability.Ready);
        var source = MatchView.Stamp(frame, status);
        foreach (var wire in new[] { JsonSerializer.SerializeToElement(frame.ToWireFrame(), ApiServer.Json),
                     JsonSerializer.SerializeToElement(source, ApiServer.Json) })
        {
            Assert.False(wire.TryGetProperty("period", out _));
            Assert.Equal(0, wire.GetProperty("matchPeriod").GetInt32());
            Assert.Equal(1, wire.GetProperty("executedStage").GetInt32());
        }
        var legacy = JsonSerializer.SerializeToElement(source with { Period = 2, MatchPeriod = null }, ApiServer.Json);
        Assert.Equal(2, legacy.GetProperty("period").GetInt32());
    }

    [Fact]
    public void PublicationIsAtomicAndReplacementDoesNotOverwriteHistory()
    {
        using var f = new LiveFixture();
        var t = f.Timeline;
        var store = t.Reads!;
        Assert.Null(store.Current.Version.SessionId);
        Assert.Null(new RealtimeMatchTimeline(f.Store, f.Graphics, publishReads: false).Reads);
        var background = t.CreateBackgroundMatchTimeline();
        Assert.Null(background.Reads);
        background.CloseBackgroundMatch();

        t.Begin(1);
        var raw = LiveFixture.Raw(1);
        raw.BallPositionValid = true;
        raw.Players[0] = raw.Players[0] with { PositionValid = true };
        raw.MomentumEvents[0] = new(0, 1, 1, 1, [], TeamSide.Home, 0, 42, 1, 43, 1, 0, 1, 1);
        raw.MomentumEventCount = 1;
        var copy = new RawRealtimeTickFrame(1);
        raw.CopyTo(copy);
        Assert.True(t.Append(copy));
        var initial = store.Current;
        Assert.False(t.Append(copy));
        Assert.Same(initial, store.Current);
        copy.Players[0] = default;
        Assert.True(initial.Frame!.Players[0].PositionValid);
        Assert.True(initial.Frame.BallPositionValid);
        var meta = initial.Metadata!;
        t.SetMetadata(meta.Home, meta.Away, meta.Players, null, null, stageName: "Final");
        Assert.Equal(initial.Version.MetadataRevision + 1, store.Current.Version.MetadataRevision);
        Assert.Equal(initial.Version.FrameRevision, store.Current.Version.FrameRevision);
        Assert.Null(meta.StageName);

        raw.MomentumEvents[0] = raw.MomentumEvents[0] with { Flags = 2 };
        raw.FinishedByFlags = true;
        raw.Sequence += 23;
        Assert.True(t.Append(raw));
        t.MarkEnded(1);
        var final = store.Current;
        Assert.Equal(2, final.Version.FrameRevision);
        Assert.Equal(2, final.Version.EventSequence);
        Assert.Equal(1, final.Version.FrameCount);
        Assert.Equal(0u, final.Metadata!.PomUid);
        Assert.True(final.Version.PomSettled);
        Assert.True(final.Session!.Frames[1].ReplaceTail);
        Assert.Same(initial.Frame, final.Session.Frames[0].Frame);
        Assert.Equal(0, final.Session.Events[1].Previous!.Value.Flags);
        Assert.Same(t.GetCurrent(), final.Frame);

        t.Begin(1);
        t.MarkInterrupted(1);
        Assert.NotEqual(initial.Version.SessionId, store.Current.Version.SessionId);
        Assert.Equal(0, store.Current.Version.FrameRevision);
        Assert.Equal(new[] { "live", "ended", "live", "interrupted" },
            store.Transitions(0, 4).Select(v => v.State));
    }

    [Fact]
    public async Task ConcurrentReadersCanRetainHeadsAcrossBlockAndSessionChanges()
    {
        using var f = new LiveFixture();
        var t = f.Timeline;
        t.Begin(1);
        var writer = Task.Run(() =>
        {
            for (int i = 1; i < 800; ++i) t.Append(LiveFixture.Raw(i));
            t.MarkInterrupted(1);
            t.Begin(1);
        });
        do
        {
            var head = t.Reads!.Current;
            if (head.Frame != null)
                Assert.Same(head.Frame, head.Session!.Frames[head.Version.FrameRevision - 1].Frame);
            await Task.Yield();
        } while (!writer.IsCompleted);
        await writer;
        Assert.Null(t.Reads!.Current.Frame);
    }
}
