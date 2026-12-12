using FMMatchLens.Contracts;
using FMMatchLens.Plugin.Sdk;
using Xunit;

public sealed class HistoryTests
{
    [Fact]
    public async Task FrozenFramePagesStayConsistentAndResumeFromAReplacement()
    {
        using var f = new LiveFixture();
        using var api = ModuleTests.Start(f);
        foreach (int tick in new[] { 1, 3, 5 }) f.Timeline.Append(LiveFixture.Raw(tick, 2));
        var first = api.OpenReadView();
        Assert.Same(first, api.OpenReadView());
        var query = new FrameQuery { Limit = 1, Selection = new() { PlayerUids = [42] } };
        var page = await api.ReadFramesAsync(first, query);
        var reference = await api.ReadFramesAsync(first, new());
        var records = new List<FrameRecord>(page.Items);

        var final = LiveFixture.Raw(5, 2);
        final.Sequence += 99;
        final.Home = final.Home with { Goals = 1 };
        final.PomUid = 42;
        final.FinishedByFlags = true;
        f.Timeline.Append(final);
        f.Timeline.MarkEnded(1);
        var ended = api.OpenReadView();
        Assert.Equal(4, ended.Through.FrameRevision);
        Assert.Equal(3, ended.Through.FrameCount);
        Assert.Equal(2, ended.Through.MissingTicks);
        Assert.Equal(ReadFailure.InvalidCursor, (await Assert.ThrowsAsync<LensReadException>(
            () => api.ReadFramesAsync(ended, query, page.NextCursor))).Failure);
        Assert.Equal(ReadFailure.InvalidCursor, (await Assert.ThrowsAsync<LensReadException>(
            () => api.ReadFramesAsync(first, new(), page.NextCursor))).Failure);
        while (page.HasMore)
        {
            var retry = await api.ReadFramesAsync(first, query, page.NextCursor);
            page = await api.ReadFramesAsync(first, query, page.NextCursor);
            Assert.Equal(retry.Items.Single().Source, page.Items.Single().Source);
            Assert.Equal(first.Through, page.Through);
            records.AddRange(page.Items);
        }
        Assert.Equal(reference.Items.Select(x => x.Source), records.Select(x => x.Source));
        Assert.All(records, x => Assert.Single(x.Motion!.Players));
        Assert.Equal(0, records.Last().Summary!.HomeGoals);
        var meta = new SnapshotRequest { Modules = LensCapabilities.Metadata };
        Assert.Null((await api.ReadSnapshotAtAsync(first, meta)).Metadata!.Match.PlayerOfMatchUid);
        Assert.Equal(42u, (await api.ReadSnapshotAtAsync(ended, meta)).Metadata!.Match.PlayerOfMatchUid);
        Assert.NotNull(page.ResumeCursor);
        var more = await api.ReadFramesAsync(ended, query, page.ResumeCursor);
        var replacement = Assert.Single(more.Items);
        Assert.Equal(FrameOperation.ReplaceTail, replacement.Operation);
        Assert.Equal(3, replacement.ReplacesRevision);
        Assert.Equal(1, replacement.MissingTicksBefore);
        Assert.Equal(1, replacement.Summary!.HomeGoals);
        Assert.Empty((await api.ReadFramesAsync(ended, query, more.ResumeCursor)).Items);

        var window = new FrameQuery { Stream = FrameStream.Window, FromTick = 1, ToTick = 5, Stride = 2, Limit = 1 };
        var begin = await api.ReadFramesAsync(ended, window);
        var end = await api.ReadFramesAsync(ended, window, begin.NextCursor);
        Assert.Equal(1, Assert.Single(begin.Items).Source.Tick);
        Assert.Equal(5, Assert.Single(end.Items).Source.Tick);
        Assert.Equal(1, end.Items.Single().Summary!.HomeGoals);
        Assert.Null(end.ResumeCursor);
        Assert.False(end.HasMore);
        Assert.Equal(3, (await api.ReadFramesAsync(ended, new() { Stream = FrameStream.Window })).Items.Count);
    }

    [Fact]
    public async Task EventSnapshotPlusUpdatesMatchesFreshSnapshotIncludingScopeRemoval()
    {
        using var f = new LiveFixture();
        using var api = ModuleTests.Start(f);
        ModuleTests.Event(f, 1, 50);
        ModuleTests.Event(f, 2, 20);
        ModuleTests.Event(f, 3, 50, flags: 1);
        var filter = new EventFilter { EventTypes = [1], Selection = new() { PlayerUids = [43] } };
        var query = new EventQuery { Limit = 1, Filter = filter };
        var view = api.OpenReadView();
        var first = await api.ReadEventsAsync(view, query);
        Assert.Equal(20, Assert.Single(first.Items).SequenceIndex);
        ModuleTests.Event(f, 4, 50, type: 2);
        ModuleTests.Event(f, 5, 60);
        var next = await api.ReadEventsAsync(view, query, first.NextCursor);
        Assert.Equal(1, Assert.Single(next.Items).Revision);
        Assert.Equal(3, next.Through.EventSequence);
        var set = first.Items.Concat(next.Items).ToDictionary(e => e.SequenceIndex);
        var latest = api.OpenReadView();
        var updates = new EventQuery { Stream = EventStream.Updates, Filter = filter, Limit = 1 };
        var delta = await api.ReadEventsAsync(latest, updates, next.ResumeCursor);
        Assert.Equal(EventNotificationKind.RemovedFromScope, Assert.Single(delta.Items).Kind);
        Assert.True(set.Remove(delta.Items.Single().SequenceIndex));
        var addition = await api.ReadEventsAsync(latest, updates, delta.NextCursor);
        set.Add(60, Assert.Single(addition.Items));
        Assert.NotNull(addition.ResumeCursor);
        var fresh = await api.ReadEventsAsync(latest, new() { Filter = filter });
        Assert.Equal(fresh.Items.Select(e => e.Sequence), set.Values.OrderBy(e => e.SequenceIndex).Select(e => e.Sequence));
        var empty = await api.ReadEventsAsync(latest, new() { Filter = new() { EventTypes = [] } });
        Assert.Empty(empty.Items);
        Assert.NotNull(empty.ResumeCursor);
        Assert.Equal(ReadFailure.InvalidCursor, (await Assert.ThrowsAsync<LensReadException>(
            () => api.ReadEventsAsync(latest, updates, empty.ResumeCursor))).Failure);
    }

    [Fact]
    public async Task CancellationExpirySwitchAndDisabledExtensionsAreDistinct()
    {
        using var f = new LiveFixture();
        long now = 1;
        using var api = new LensProvider(f.Timeline.Reads!, automatic: false, clock: () => now);
        Assert.Equal(ReadFailure.Unavailable, Assert.Throws<LensReadException>(api.OpenReadView).Failure);
        api.SetAvailability(LensAvailability.Ready);
        Assert.Equal(ReadFailure.NoSession, Assert.Throws<LensReadException>(api.OpenReadView).Failure);
        f.Timeline.Begin(1);
        var view = api.OpenReadView();
        Assert.Empty((await api.ReadFramesAsync(view, new())).Items);
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
            api.ReadEventsAsync(view, new(), cancellationToken: new(true)));
        await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => api.ReadFramesAsync(view, new() { Limit = 257 }));
        now += 30_001;
        Assert.Equal(ReadFailure.CursorExpired, (await Assert.ThrowsAsync<LensReadException>(
            () => api.ReadFramesAsync(view, new()))).Failure);
        var renewed = api.OpenReadView();
        var marker = (await api.ReadEventsAsync(renewed, new())).ResumeCursor;
        f.Timeline.MarkInterrupted(1);
        f.Timeline.Begin(1);
        Assert.Equal(ReadFailure.SessionChanged, (await Assert.ThrowsAsync<LensReadException>(
            () => api.ReadFramesAsync(renewed, new()))).Failure);
        Assert.Equal(ReadFailure.SessionChanged, (await Assert.ThrowsAsync<LensReadException>(
            () => api.ReadEventsAsync(api.OpenReadView(), new() { Stream = EventStream.Updates }, marker))).Failure);
        ModuleTests.Event(f, 1, 1);
        using var restricted = new LensProvider(f.Timeline.Reads!, false, LensCapabilities.History | LensCapabilities.EventReplay);
        restricted.SetAvailability(LensAvailability.Ready);
        Assert.True(restricted.TryGetLatestSummary(out _));
        await Assert.ThrowsAsync<NotSupportedException>(() => restricted.ReadFramesAsync(restricted.OpenReadView(), new()));
        await Assert.ThrowsAsync<NotSupportedException>(() => restricted.ReadEventsAsync(restricted.OpenReadView(), new()));
    }

}
