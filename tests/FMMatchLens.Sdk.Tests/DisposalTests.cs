using FMMatchLens.Contracts;
using FMMatchLens.Plugin.Sdk;
using Xunit;

public class DisposalTests
{
    private static readonly TimeSpan Timeout = TimeSpan.FromSeconds(5);

    [Theory]
    [InlineData(CallbackThread.UnityUpdate, false)]
    [InlineData(CallbackThread.UnityUpdate, true)]
    [InlineData(CallbackThread.Background, false)]
    [InlineData(CallbackThread.Background, true)]
    public async Task ExternalDisposeDrainsCallbacksWithoutHoldingTheProviderLock(
        CallbackThread thread, bool unload)
    {
        using var f = new LiveFixture();
        using var api = new LensProvider(f.Timeline.Reads!, automatic: false);
        api.SetAvailability(LensAvailability.Ready);
        f.Timeline.Begin(1);
        f.Timeline.Append(LiveFixture.Raw(1));
        using var entered = new ManualResetEventSlim();
        using var release = new ManualResetEventSlim();
        var reentry = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        int calls = 0;
        using var sub = api.SubscribeSummary(_ =>
        {
            Interlocked.Increment(ref calls);
            entered.Set();
            if (!release.Wait(Timeout)) { reentry.TrySetResult(false); return; }
            try
            {
                using var nested = api.SubscribeLifecycle(_ => { });
                reentry.TrySetResult(!unload);
            }
            catch (ObjectDisposedException) { reentry.TrySetResult(unload); }
        }, new() { Thread = thread });
        var pump = thread == CallbackThread.UnityUpdate ? Task.Run(api.Pump) : Task.CompletedTask;
        Task stop = Task.CompletedTask;
        Task concurrentStop = Task.CompletedTask;
        try
        {
            Assert.True(entered.Wait(Timeout));
            f.Timeline.Append(LiveFixture.Raw(2));
            api.Prepare();
            stop = Task.Run(() => { if (unload) api.Dispose(); else sub.Dispose(); });
            Assert.True(SpinWait.SpinUntil(() => sub.GetDiagnostics().DisabledReason != null, Timeout));
            Assert.False(stop.IsCompleted);
            Assert.Equal(0, sub.GetDiagnostics().Pending);
            if (unload)
            {
                concurrentStop = Task.Run(api.Dispose);
            }
            release.Set();
            await Task.WhenAll(stop, concurrentStop, pump).WaitAsync(Timeout);
            Assert.True(await reentry.Task.WaitAsync(Timeout));
            api.Prepare();
            api.Pump();
            Assert.Equal(1, Volatile.Read(ref calls));
            Assert.Equal(0, sub.GetDiagnostics().CallbackErrors);
        }
        finally
        {
            release.Set();
            await Task.WhenAll(stop, concurrentStop, pump).WaitAsync(Timeout);
        }
    }

    [Theory]
    [InlineData(CallbackThread.UnityUpdate, false)]
    [InlineData(CallbackThread.UnityUpdate, true)]
    [InlineData(CallbackThread.Background, false)]
    [InlineData(CallbackThread.Background, true)]
    public async Task CallbackCanDisposeItselfOrItsProvider(CallbackThread thread, bool unload)
    {
        using var f = new LiveFixture();
        using var api = new LensProvider(f.Timeline.Reads!, automatic: false);
        api.SetAvailability(LensAvailability.Ready);
        var completed = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        ILensSubscription? sub = null;
        int calls = 0;
        // Start without a frame so the handle is assigned before background dispatch can begin.
        sub = api.SubscribeSummary(_ =>
        {
            Interlocked.Increment(ref calls);
            if (unload) api.Dispose(); else sub!.Dispose();
            completed.TrySetResult();
        }, new() { Thread = thread });
        using (sub)
        {
            f.Timeline.Begin(1);
            f.Timeline.Append(LiveFixture.Raw(1));
            api.Prepare();
            await Task.Run(api.Pump).WaitAsync(Timeout);
            await completed.Task.WaitAsync(Timeout);
            api.Prepare();
            api.Pump();
            Assert.Equal(1, Volatile.Read(ref calls));
            Assert.Equal(0, sub.GetDiagnostics().CallbackErrors);
        }
    }

    [Fact]
    public async Task ConcurrentCallbacksCanUnloadTheSameProvider()
    {
        using var f = new LiveFixture();
        using var api = new LensProvider(f.Timeline.Reads!, automatic: false);
        api.SetAvailability(LensAvailability.Ready);
        using var both = new CountdownEvent(2);
        var finished = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        int completions = 0;
        Action<SummarySnapshot> callback = _ =>
        {
            both.Signal();
            if (!both.Wait(Timeout)) return;
            api.Dispose();
            if (Interlocked.Increment(ref completions) == 2) finished.TrySetResult();
        };
        using var first = api.SubscribeSummary(callback, new() { Thread = CallbackThread.Background });
        using var second = api.SubscribeSummary(callback, new() { Thread = CallbackThread.Background });
        f.Timeline.Begin(1);
        f.Timeline.Append(LiveFixture.Raw(1));
        api.Prepare();
        await finished.Task.WaitAsync(Timeout);
        Assert.Equal("provider_unloaded", first.GetDiagnostics().DisabledReason);
        Assert.Equal("provider_unloaded", second.GetDiagnostics().DisabledReason);
    }
}
