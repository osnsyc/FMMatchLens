# BepInEx 6 IL2CPP scoreboard example

1. Install the complete host plugin, set `Enabled = true` under `[Sdk]` in `BepInEx/config/com.fmmatchlens.plugin.cfg`, and restart the game. If you only use mods, you can set `Enabled = false` under `[Http]`.
2. With the standalone developer kit, run `dotnet build examples/MinimalConsumer -c Release -p:BepInExDir="D:/FM/BepInEx"`, pointing to an installation with generated interop assemblies. With repository sources, run `./.github/scripts/prepare-plugin-dependencies.ps1` and `dotnet build examples/MinimalConsumer -c Release` from the repository root. Copy only the generated `MinimalConsumer.dll` into your BepInEx plugin directory. The host supplies the single runtime copy of Contracts.
3. Wait for a match to start and check the scores in the log. The last frame remains readable after the match ends. Rebuild local state using `SessionId` when switching matches. The example rediscovers the provider after the host is unloaded and reloaded.

This example has a hard dependency on the host. Plugins with a soft dependency should isolate code referencing Contracts in a separate bridge assembly and load it only after checking that the host and a compatible Contracts major version are present. Callbacks run on Unity Update by default; avoid blocking or synchronously waiting for asynchronous tasks. Hot snapshots can be read from other managed threads. Positions are in meters, missing positions are null, and negative player IDs are valid only within the current match.

## On-demand subscriptions

Discover the extension with `api is ISnapshotReader reader` and check `api.Capabilities` first. Specify Modules and Selection with `ReadSnapshotAsync` or `SubscribeSnapshot`. Identical versions and filters share read-only objects. Team and PlayerUids are intersected. Filters apply to player lists; team totals, formations, and team tactics remain complete. Metadata exposes only entity type, UID, and availability for resources. Unavailable or unrequested modules are null. PomSettled distinguishes pending settlement from a settled result without a player of the match.

```csharp
var request = new SnapshotRequest
{
    Modules = LensCapabilities.Motion | LensCapabilities.Statistics,
    Selection = new PlayerSelection { Team = TeamSide.Home }
};
var handle = reader.SubscribeSnapshot(request, view => Render(view),
    new SnapshotSubscriptionOptions { MaxRateHz = 4 });
```

State updates may be coalesced. Event subscriptions begin with the first change after registration; filters match either the initiator or recipient. Upsert by (SessionId, SequenceIndex), and remove an item from the local filtered result when RemovedFromScope is received. Check RequiresResync with GetDiagnostics(); rebuild state and subscriptions after an overflow. A subscription is disabled after consecutive callback exceptions or three consecutive callbacks exceeding the Unity soft budget of 2 ms. Explicitly select CallbackThread.Background for background dispatch, which must not access Unity objects. Dispose all subscriptions on exit.
