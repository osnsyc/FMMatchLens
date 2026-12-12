extern alias unity;
using BepInEx;
using BepInEx.Unity.IL2CPP;
using FMMatchLens.Contracts;

namespace FMMatchLens.Examples;

[BepInPlugin("example.lens.scoreboard", "Scoreboard", "1.0.0")]
[BepInDependency(LensApi.PluginId, BepInDependency.DependencyFlags.HardDependency)]
public sealed class ScoreboardPlugin : BasePlugin
{
    private ILensMatchDataProvider? _provider;
    private ILensSubscription? _scores;
    private DiscoveryPump? _pump;

    public override void Load()
    {
        _pump = AddComponent<DiscoveryPump>();
        DiscoveryPump.Step = Discover;
        Discover();
    }

    private void Discover()
    {
        var current = LensApi.TryGetProvider();
        if (ReferenceEquals(current, _provider)) return;
        _scores?.Dispose();
        _provider = current;
        if (current is not { ApiMajorVersion: 1 }) return;
        try
        {
            _scores = current.SubscribeSummary(score => Log.LogInfo($"{score.HomeGoals} - {score.AwayGoals}"),
                new SummarySubscriptionOptions { MaxRateHz = 1, EmitInitial = true });
        }
        catch (ObjectDisposedException) { _provider = null; }
    }

    public override bool Unload()
    {
        DiscoveryPump.Step = null;
        _scores?.Dispose();
        if (_pump is not null) unity::UnityEngine.Object.Destroy(_pump);
        return true;
    }
}

public sealed class DiscoveryPump(nint pointer) : unity::UnityEngine.MonoBehaviour(pointer)
{
    internal static Action? Step;
    public void Update() => Step?.Invoke();
}
