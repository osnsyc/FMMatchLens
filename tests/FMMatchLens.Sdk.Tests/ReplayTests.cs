using FMMatchLens.Contracts;
using FMMatchLens.Plugin.Queries;
using FMMatchLens.Plugin.Sdk;
using FMMatchLens.Plugin.Services;
using Xunit;
using Xunit.Abstractions;

public class ReplayTests(ITestOutputHelper log)
{
    public static IEnumerable<object[]> Archives()
    {
        // CI is deterministic without a network dependency. Local measurements
        // may additionally replay a trusted ordered archive from disk.
        yield return new object[] { false };
        if (Environment.GetEnvironmentVariable("FMML_TEST_ARCHIVE") is { Length: > 0 })
            yield return new object[] { true };
    }

    [Theory]
    [MemberData(nameof(Archives))]
    public async Task OneItemPagesReproduceDecodedFramesAndLogicalEvents(bool external)
    {
        using var f = new LiveFixture();
        f.Timeline.Begin(1);
        ModuleTests.Event(f, 1, 12);
        ModuleTests.Event(f, 2, 12, flags: 1);
        ModuleTests.Event(f, 4, 15);
        f.Timeline.MarkEnded(1);
        var file = external ? Environment.GetEnvironmentVariable("FMML_TEST_ARCHIVE")! : f.Store.LastCompletedPath!;
        Assert.True(ArchiveReader.TryScan(file, 0, null, 1, int.MaxValue, true, out var scan, strict: true));
        Assert.NotEmpty(scan.Frames);
        Assert.NotNull(scan.Metadata);
        var source = new LiveReadStore();
        source.Begin(scan.Summary.MatchId);
        var events = new MomentumEventReconciler();
        int count = 0, previous = 0, gaps = 0;
        foreach (var frame in scan.Frames)
        {
            Assert.True(frame.Tick > previous || count == 0);
            gaps += Math.Max(0, frame.Tick - previous - 1);
            previous = frame.Tick;
            source.Commit(frame, scan.Metadata, false, events.Apply(frame.Tick, frame.MomentumEvents),
                0, ++count, gaps, false);
        }
        source.Finish("ended");
        using var api = new LensProvider(source, automatic: false);
        api.SetAvailability(LensAvailability.Ready);
        var view = api.OpenReadView();
        Assert.Equal(gaps, view.Through.MissingTicks);

        var query = new FrameQuery { Modules = LensCapabilities.Summary | LensCapabilities.Statistics, Limit = 1 };
        PageCursor? cursor = null;
        foreach (var expected in scan.Frames)
        {
            var page = await api.ReadFramesAsync(view, query, cursor);
            var actual = Assert.Single(page.Items);
            Assert.Equal(expected.Sequence, actual.Source.CaptureSequence);
            Assert.Equal(expected.Tick, actual.Source.Tick);
            Assert.Equal(expected.Home.Goals, actual.Summary!.HomeGoals);
            Assert.Equal(expected.Away.Goals, actual.Summary.AwayGoals);
            Assert.Equal(expected.Players.Count, actual.Statistics!.Players.Count);
            Assert.Equal(expected.Home.Xg, actual.Statistics.Home.Xg);
            cursor = page.NextCursor;
        }
        Assert.Null(cursor);
        var logical = events.GetSnapshot();
        var filter = new EventQuery { Limit = 1 };
        foreach (var expected in logical)
        {
            var page = await api.ReadEventsAsync(view, filter, cursor);
            var actual = Assert.Single(page.Items);
            Assert.Equal(expected.SequenceIndex, actual.SequenceIndex);
            Assert.Equal(expected.Revision, actual.Revision);
            Assert.Equal(expected.Event.Flags, actual.Event!.Flags);
            cursor = page.NextCursor;
        }
        Assert.Null(cursor);
        Assert.Equal(events.LatestUpdateSequence, view.Through.EventSequence);
        log.WriteLine($"{count} frames, {logical.Count} events, {view.Through.EventSequence} updates.");
    }
}
