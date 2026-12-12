using FMMatchLens.Contracts;
using FMMatchLens.Plugin.Domain;
using FMMatchLens.Plugin.Queries;
using FMMatchLens.Plugin.Sdk;
using Side = FMMatchLens.Plugin.Domain.TeamSide;
using Xunit;

public class ModuleTests
{
    internal static LensProvider Start(LiveFixture f, LensCapabilities disabled = LensCapabilities.None)
    {
        var api = new LensProvider(f.Timeline.Reads!, automatic: false, disabled);
        api.SetAvailability(LensAvailability.Ready);
        f.Timeline.Begin(1);
        return api;
    }

    internal static void Event(LiveFixture f, int tick, int id, int type = 1, int flags = 0)
    {
        var raw = LiveFixture.Raw(tick);
        raw.MomentumEvents[0] = new(0, 1, 1, 1, [new(2, 3)], Side.Home, 0, 42, 1, 43, type, flags, id, 1);
        raw.MomentumEventCount = 1;
        Assert.True(f.Timeline.Append(raw));
    }

    [Fact]
    public async Task FrozenSelectionsShareProjectionsAndNestedCollections()
    {
        using var f = new LiveFixture();
        using var api = Start(f);
        var raw = LiveFixture.Raw(1, 2);
        raw.Home = raw.Home with { PossessionWonZone5 = 9 };
        raw.Players[0] = raw.Players[0] with { ShortPassesCompleted = 11, Morale = 18 };
        var team = new TacticalTeamData("ready", null, null, [1, 2], null, []);
        raw.Tactics = new(1, 23, team, team);
        raw.Momentum[0] = new(1, 1, 2, 3);
        raw.MomentumCount = 1;
        f.Timeline.Append(raw);
        var ids = new List<uint> { 42, 42 };
        var request = new SnapshotRequest { Modules = MatchView.Modules, Selection = new() { PlayerUids = ids } };
        var pending = api.ReadSnapshotAsync(request);
        ids[0] = 43;
        var first = await pending;
        var normalized = new SnapshotRequest { Modules = MatchView.Modules, Selection = new() { PlayerUids = [42] } };
        Assert.Same(first, await api.ReadSnapshotAsync(normalized));
        Assert.NotSame(first, await api.ReadSnapshotAsync(request));
        Assert.Equal(11, Assert.Single(first.Statistics!.Players).Statistics.ShortPassesCompleted);
        Assert.Equal(9, first.Statistics.Home.PossessionWonZone5);
        Assert.Single(first.Metadata!.Players);
        Assert.Single(first.Ratings!.Players);
        Assert.Single(first.Motion!.Players);
        Assert.Throws<NotSupportedException>(() => ((IList<byte>)first.Tactics!.Home.PersonalOpposition!)[0] = 99);
        var shared = await api.ReadSnapshotAsync(new() { Modules = LensCapabilities.Metadata });
        var next = LiveFixture.Raw(2, 2);
        next.Tactics = raw.Tactics;
        next.Momentum[0] = new(3, 2, 2, 3);
        next.MomentumCount = 1;
        f.Timeline.Append(next);
        var current = await api.ReadSnapshotAsync(new() { Modules = MatchView.Modules });
        Assert.Same(shared.Metadata, current.Metadata);
        Assert.Same(first.Tactics, current.Tactics);
        Assert.Single(first.Momentum!.Momentum);
        Assert.Equal(2, current.Momentum!.Momentum.Count);
        Assert.Equal(1, current.Status.TacticsRevision);
        Assert.Equal(2, current.Status.FrameRevision);
        Assert.Equal(1, first.Status.FrameRevision);
        Assert.Empty((await api.ReadSnapshotAsync(new()
        {
            Modules = LensCapabilities.Motion, Selection = new() { PlayerUids = [] }
        })).Motion!.Players);
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => api.ReadSnapshotAsync(normalized, new(true)));
    }

    [Fact]
    public void EventScopeExitBackpressureAndReentrantDispose()
    {
        using var f = new LiveFixture();
        using var api = Start(f);
        var received = new List<MatchEventNotification>();
        var types = new List<int> { 1 };
        using var events = api.SubscribeEvents(received.Add, new() { Filter = new() { EventTypes = types } });
        types.Clear();
        var mirrored = new List<MatchEventNotification>();
        using var mirror = api.SubscribeEvents(mirrored.Add);
        using var overflow = api.SubscribeEvents(_ => { }, new() { Capacity = 1 });
        Event(f, 1, 100);
        Event(f, 2, 100, 2);
        api.Prepare();
        Assert.True(overflow.GetDiagnostics().RequiresResync);
        Assert.Equal(1, overflow.GetDiagnostics().Dropped);
        for (int i = 0; i < 4; ++i) api.Pump();
        Assert.Same(mirrored[0], received[0]);
        Assert.Equal(EventNotificationKind.Upsert, received[0].Kind);
        Assert.Equal(EventNotificationKind.RemovedFromScope, received[1].Kind);
        Assert.Null(received[1].Event);
        Assert.Equal(2, received[1].ObservedTick);
        ILensSubscription? self = null;
        self = api.SubscribeSummary(_ => { self!.Dispose(); self.Dispose(); api.Pump(); });
        api.Pump();
        Assert.Equal("disposed", self.GetDiagnostics().DisabledReason);
    }

    [Fact]
    public async Task ExceptionsAreIsolatedAndBackgroundDeliveryIsExplicit()
    {
        using var f = new LiveFixture();
        using var api = Start(f, LensCapabilities.Tactics);
        Assert.False(api.Capabilities.HasFlag(LensCapabilities.Tactics));
        Assert.Throws<NotSupportedException>(() => api.SubscribeSnapshot(new() { Modules = LensCapabilities.Tactics }, _ => { }));
        using var broken = api.SubscribeEvents(_ => throw new InvalidOperationException());
        using var slow = api.SubscribeEvents(_ => Thread.Sleep(5));
        var good = new List<MatchEventNotification>();
        using var healthy = api.SubscribeEvents(good.Add);
        var source = new TaskCompletionSource<SummarySnapshot>(TaskCreationOptions.RunContinuationsAsynchronously);
        using var background = api.SubscribeSummary(s => source.TrySetResult(s), new() { Thread = CallbackThread.Background });
        for (int i = 1; i <= 4; ++i) Event(f, i, i);
        api.Prepare();
        Assert.Equal(4, (await source.Task.WaitAsync(TimeSpan.FromSeconds(3))).Source.Tick);
        for (int i = 0; i < 16; ++i) api.Pump();
        Assert.Equal(3, broken.GetDiagnostics().CallbackErrors);
        Assert.Equal("slow_callback", slow.GetDiagnostics().DisabledReason);
        Assert.Equal(4, good.Count);
    }

    [Fact]
    public void CoalescesInitialStateWithoutMissingTerminalUpdate()
    {
        using var f = new LiveFixture();
        using var api = Start(f);
        Event(f, 1, 1);
        var snapshots = new List<LensSnapshot>();
        using var sub = api.SubscribeSnapshot(new() { Modules = LensCapabilities.Statistics }, snapshots.Add);
        api.Prepare();
        Event(f, 2, 2);
        api.Prepare();
        f.Timeline.MarkEnded(1);
        api.Prepare();
        api.Pump();
        Assert.Equal(LensState.Ended, Assert.Single(snapshots).Status.State);
        Assert.Equal(2, sub.GetDiagnostics().Coalesced);
        Assert.False(sub.GetDiagnostics().RequiresResync);
    }
}
