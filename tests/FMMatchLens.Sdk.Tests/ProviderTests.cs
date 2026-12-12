using System.Diagnostics;
using FMMatchLens.Contracts;
using FMMatchLens.Plugin.Sdk;
using Xunit;
using Xunit.Abstractions;

public class ProviderTests(ITestOutputHelper log)
{
    [Fact]
    public async Task ArchiveExtensionWorksWithoutHttpAndCanBeDisabled()
    {
        using var f = new LiveFixture();
        f.Timeline.Begin(1);
        f.Timeline.Append(LiveFixture.Raw(1));
        f.Timeline.MarkEnded(1);
        using var api = new LensProvider(f.Timeline.Reads!, false, catalog: f.Store.Catalog);
        api.Register();
        Assert.Equal(1, api.ApiMinorVersion);
        var archives = await api.ListArchivesAsync(new ArchiveFilter(Sort: "startedAt", PageSize: 1));
        var archive = Assert.Single(archives.Items);
        var preview = await api.ReadArchivePreviewAsync(archive.Id);
        Assert.NotNull(preview);
        Assert.StartsWith("a-", preview.Id);
        using var disabled = new LensProvider(f.Timeline.Reads!, false, LensCapabilities.Archives, catalog: f.Store.Catalog);
        Assert.False(disabled.Capabilities.HasFlag(LensCapabilities.Archives));
        Assert.Equal(ReadFailure.Unavailable, (await Assert.ThrowsAsync<LensReadException>(
            () => disabled.ListArchivesAsync(new()))).Failure);
    }

    [Fact]
    public void WithoutHttpCanDiscoverSubscribeReadAndReload()
    {
        using var f = new LiveFixture();
        using var api = new LensProvider(f.Timeline.Reads!, automatic: false);
        api.Register();
        Assert.Same(api, LensApi.TryGetProvider());
        Assert.Equal(LensAvailability.Pending, api.Status.Availability);
        var lifecycle = new List<LensStatus>();
        using var changes = api.SubscribeLifecycle(lifecycle.Add);
        api.Pump();
        api.SetAvailability(LensAvailability.Ready);
        api.Prepare();
        api.Pump();
        Assert.Equal(LensState.Waiting, lifecycle.Last().State);
        Assert.False(api.TryGetLatestMotion(out _));
        f.Timeline.Begin(1);
        var raw = LiveFixture.Raw(1, 2);
        raw.Players[0] = raw.Players[0] with { PositionValid = true, X = 0, Y = 0 };
        raw.Players[1] = raw.Players[1] with { PlayerId = -2 };
        f.Timeline.Append(raw);
        Assert.True(api.TryGetLatestMotion(out var motion));
        Assert.Null(motion.BallPosition);
        Assert.Equal(new Position3(0, 0), motion.Players[0].Position);
        Assert.Null(motion.Players[1].Position);
        Assert.Null(motion.Players[1].Uid);
        Assert.Throws<NotSupportedException>(() => ((IList<MotionPlayerSnapshot>)motion.Players).Clear());

        var scores = new List<SummarySnapshot>();
        using var sub = api.SubscribeSummary(scores.Add);
        api.Prepare();
        Assert.Empty(scores);
        api.Pump();
        api.Pump();
        Assert.Single(scores);
        raw.Sequence += 42;
        raw.FinishedByFlags = true;
        f.Timeline.Append(raw);
        f.Timeline.MarkEnded(1);
        api.Prepare();
        api.Pump();
        api.Pump();
        Assert.Equal(2, scores.Count);
        Assert.Equal(2, scores.Last().Source.Status.FrameRevision);
        Assert.Equal(LensState.Ended, lifecycle.Last().State);
        Assert.True(api.TryGetLatestSummary(out var final));
        Assert.Same(final, scores.Last());
        var session = api.Status.SessionId;
        f.Timeline.Begin(1);
        Assert.NotEqual(session, api.Status.SessionId);
        Assert.False(api.TryGetLatestMotion(out _));
        api.Dispose();
        Assert.Null(LensApi.TryGetProvider());
        Assert.Equal(LensAvailability.Unavailable, api.Status.Availability);
        Assert.Equal("provider_unloaded", sub.GetDiagnostics().DisabledReason);
        using var next = new LensProvider(f.Timeline.Reads!, automatic: false);
        next.Register();
        Assert.Same(next, LensApi.TryGetProvider());
    }

    [Fact]
    public void WarmReadsDoNotAllocate()
    {
        using var f = new LiveFixture();
        using var api = new LensProvider(f.Timeline.Reads!, false);
        api.SetAvailability(LensAvailability.Ready);
        f.Timeline.Begin(1);
        f.Timeline.Append(LiveFixture.Raw(1, 22));
        Assert.True(api.TryGetLatestSummary(out _));
        Assert.True(api.TryGetLatestMotion(out _));
        var samples = new long[100_000];
        var before = GC.GetAllocatedBytesForCurrentThread();
        for (int i = 0; i < samples.Length; ++i)
        {
            var start = Stopwatch.GetTimestamp();
            api.TryGetLatestSummary(out _);
            api.TryGetLatestMotion(out _);
            samples[i] = Stopwatch.GetTimestamp() - start;
        }
        var bytes = GC.GetAllocatedBytesForCurrentThread() - before;
        Array.Sort(samples);
        log.WriteLine($"100k pairs: {bytes} B, P95 = {samples[94999] * 1e6 / Stopwatch.Frequency:F3} us");
        Assert.Equal(0, bytes);
    }
}
