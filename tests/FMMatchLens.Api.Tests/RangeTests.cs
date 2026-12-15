using FMMatchLens.Plugin.Domain;
using FMMatchLens.Plugin.Services;
using Xunit;

public class RangeTests
{
    [Fact]
    public void SparseV1WindowsMatchLinearSelectionAcrossBlocks()
    {
        using var f = new LiveFixture();
        f.Timeline.Begin(1);
        var ticks = Enumerable.Range(1, 1050).Select(i => i * 3).ToArray();
        foreach (var tick in ticks) Assert.True(f.Timeline.Append(LiveFixture.Raw(tick)));
        var queries = new FMMatchLens.Plugin.Queries.MatchQueryService(f.Timeline.Reads!, FMMatchLens.Contracts.LensAvailability.Ready);
        var lease = queries.Resolve(queries.OpenView());
        var random = new Random(812);
        for (var test = 0; test < 200; test++)
        {
            var from = random.Next(3200);
            var to = random.Next(from, 3400);
            var stride = random.Next(1, 16);
            var limit = random.Next(1, 200);
            var page = FMMatchLens.Plugin.Queries.HistoryQueryService.Select(lease,
                new FMMatchLens.Contracts.FrameQuery { Stream = FMMatchLens.Contracts.FrameStream.Window,
                    FromTick = from, ToTick = to, Stride = stride, Limit = limit },
                FMMatchLens.Plugin.Queries.FrozenSelection.All, null, "full", CancellationToken.None);
            Assert.Equal(ticks.Where(t => t >= from && t <= to).Where((_, i) => i % stride == 0).Take(limit),
                page.Items.Select(x => x.Change.Frame.Tick));
        }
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
