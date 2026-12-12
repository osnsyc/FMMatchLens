using FMMatchLens.Plugin.Domain;
using FMMatchLens.Plugin.Services;
using Xunit;

public class RangeTests
{
    [Fact]
    public void SparseWindowsMatchLinearSelectionAcrossBlocks()
    {
        using var f = new LiveFixture();
        f.Timeline.Begin(1);
        var ticks = Enumerable.Range(1, 1050).Select(i => i * 3).ToArray();
        foreach (var tick in ticks) Assert.True(f.Timeline.Append(LiveFixture.Raw(tick)));
        var random = new Random(812);
        for (var test = 0; test < 200; test++)
        {
            var from = random.Next(-1, 3200);
            int? to = test % 3 == 0 ? null : test % 5 == 0 ? int.MaxValue : random.Next(3200);
            var stride = test % 7 == 0 ? int.MaxValue : random.Next(-2, 16);
            var limit = random.Next(-1, 200);
            var page = f.Timeline.GetFrames(from, to, stride, limit);
            var expected = ticks.Where(t => t >= from && (!to.HasValue || t <= to))
                .Where((_, i) => i % Math.Clamp(stride, 1, 1000) == 0).Take(Math.Max(limit, 1));
            Assert.Equal(expected, page.Frames.Select(x => x.Tick));
            Assert.Equal(ticks.Length, page.TotalFrameCount);
        }
        var before = f.Timeline.GetFrames(ticks[^1], null, 1);
        var final = LiveFixture.Raw(ticks[^1]);
        final.Sequence++;
        final.FinishedByFlags = true;
        Assert.True(f.Timeline.Append(final));
        Assert.Equal(final.Sequence - 1, Assert.Single(before.Frames).Sequence);
        Assert.Equal(final.Sequence, Assert.Single(f.Timeline.GetFrames(ticks[^1], null, 1).Frames).Sequence);
    }

    [Fact]
    public void UpdatesUseExclusiveSequenceEvenOnRevisionsAndReset()
    {
        var reconciler = new MomentumEventReconciler();
        var data = new NativeMomentumEventData(0, 1, 1, 1, [], TeamSide.Home, 0, 42, 1, 43, 1, 0, 1, 1);
        reconciler.Apply(1, [data, data with { Flags = 2 }, data with { SequenceIndex = 5 }]);
        Assert.Equal(1, Assert.Single(reconciler.GetUpdatesAfter(long.MinValue, 0)).UpdateSequence);
        Assert.Equal(1, Assert.Single(reconciler.GetUpdatesAfter(1, 1)).Revision);
        Assert.Equal(3, Assert.Single(reconciler.GetUpdatesAfter(2, 99999)).UpdateSequence);
        Assert.Empty(reconciler.GetUpdatesAfter(long.MaxValue, 5));
        reconciler.Reset();
        Assert.Empty(reconciler.GetUpdatesAfter(-1, 5));
    }
}
