# FMMatchLens SDK

The FMMatchLens SDK gives BepInEx 6 IL2CPP mods read-only access to match data in the game process. The FMMatchLens host uses the `FMMatchLens.Contracts` 1.1.0 package and advertises SDK API version 1.1. The SDK works independently of the [HTTP API](../api-v1/README.md).

## Install and build

1. Install the complete FMMatchLens host plugin. Set `Enabled = true` under `[Sdk]` in `BepInEx/config/com.fmmatchlens.plugin.cfg` and restart the game. The SDK is disabled by default. Mods can use the SDK with `[Http] Enabled = false`.
2. Target `net6.0` in your mod project. Add `FMMatchLens.Contracts.1.1.0.nupkg` from the developer kit's `nuget/` directory to your package sources and reference it as shown below. For a direct assembly reference, use `ref/net6.0/FMMatchLens.Contracts.dll` with `Private="false"`.
3. Deploy your mod DLL. FMMatchLens provides the single runtime copy of `FMMatchLens.Contracts.dll`.
4. For a smoke test, run the scoreboard example from the extracted developer kit. Point `BepInExDir` at an installation that has already generated its interop assemblies. Copy the resulting `MinimalConsumer.dll` into your BepInEx plugins directory and start a match to see the score in the log.

```xml
<PackageReference Include="FMMatchLens.Contracts" Version="1.1.0" ExcludeAssets="runtime" />
```

```powershell
dotnet build examples/MinimalConsumer -c Release -p:BepInExDir="D:/FM/BepInEx"
```

[Example source and build instructions](../../examples/MinimalConsumer/README.md) · [Configuration example](../../config/com.fmmatchlens.plugin.cfg.example)

## Discover the provider

A mod that requires FMMatchLens can declare `[BepInDependency(LensApi.PluginId, BepInDependency.DependencyFlags.HardDependency)]`. The dependency establishes load order. Use `LensApi.TryGetProvider()` to check whether the SDK provider is registered and check `ApiMajorVersion` before using it. A soft-dependency mod should isolate code that references Contracts in a bridge assembly and load that bridge after finding the host and a compatible assembly.

```csharp
using FMMatchLens.Contracts;

var api = LensApi.TryGetProvider();
if (api is { ApiMajorVersion: 1 } &&
    api.TryGetLatestSummary(out var score))
{
    Console.WriteLine($"{score.HomeGoals} - {score.AwayGoals}");
}
```

Provider discovery can succeed while capture is still starting. Use `api.Status.Availability` (`Pending`, `Ready`, or `Unavailable`) and `api.Status.State` (`Waiting`, `Live`, `Ended`, or `Interrupted`) to track it. The latest getters return `false` until a snapshot exists. The last published snapshot stays readable after the match ends or is interrupted, until the session changes. Rebuild session-scoped state when `SessionId` changes. If the host unloads and later reloads, dispose old subscriptions and rediscover the provider.

## Capabilities

Check both the capability flag and the extension interface. The host can disable individual optional flags through `[Sdk] DisabledModules`. Summary and Motion are always available on a registered provider, and individual snapshots depend on captured data.

| Capability | Interface and methods |
| --- | --- |
| `Summary`, `Motion` | `ILensMatchDataProvider` provides `TryGetLatestSummary`, `TryGetLatestMotion`, `SubscribeSummary`, and `SubscribeLifecycle`. |
| `Summary`, `Motion`, `Statistics`, `Metadata`, `Tactics`, `Ratings`, `Momentum` | `ISnapshotReader.ReadSnapshotAsync` and `SubscribeSnapshot` accept a mask of snapshot modules and an optional player selection. |
| `Events` | `ISnapshotReader.SubscribeEvents` delivers new event changes. |
| `History` | `IHistoryReader.ReadFramesAsync` reads live-session frame changes or tick windows. |
| `EventReplay` | `IEventReader.ReadEventsAsync` reads logical event snapshots and updates from the live session. |
| `Archives` | `IArchiveReader` lists completed archives and reads previews and events. Introduced in SDK 1.1. |

Snapshot filters apply to player lists. Team totals and team tactics retain their full team scope. `PlayerSelection.Team` and `PlayerUids` intersect. A null UID list selects all UIDs within the team scope, while an empty list selects none. Unrequested modules or modules without data are null. Including a disabled or unsupported module in a request is an error.

Positions use meters from pitch center, with lateral X, longitudinal Y, and height Z. Missing positions are null. A negative player ID is valid only within the current session. `PomSettled` indicates whether the player-of-the-match result has settled, which can happen with no selected player. Metadata supplies entity type, UID, and availability for image references. The HTTP API also offers image bytes, full archive downloads, and match-library preference writes.

[Core contract](../../src/FMMatchLens.Contracts/LensApi.cs) · [Snapshot modules](../../src/FMMatchLens.Contracts/Modules.cs) · [Public API baseline](../../tests/FMMatchLens.Sdk.Tests/PublicApi.txt)

## Poll and subscribe

Poll the latest getters or await `ReadSnapshotAsync` at the cadence your mod needs. Repeated reads may see the same published revision. For continuous updates, use `SubscribeSummary` or `SubscribeSnapshot`. Each subscription can set `MaxRateHz` from **0.1 to 120 Hz**, with a default of **4 Hz**. This caps live state delivery. Capture runs at its own cadence, and undelivered state updates may be coalesced. Event and lifecycle subscriptions deliver changes without a `MaxRateHz` option.

```csharp
ILensSubscription? SubscribeHomeMotion(Action<LensSnapshot> render)
{
    var api = LensApi.TryGetProvider();
    const LensCapabilities modules = LensCapabilities.Motion | LensCapabilities.Statistics;
    if (api is not { ApiMajorVersion: 1 } ||
        api is not ISnapshotReader reader ||
        (api.Capabilities & modules) != modules)
        return null;

    var request = new SnapshotRequest
    {
        Modules = modules,
        Selection = new PlayerSelection { Team = TeamSide.Home }
    };

    return reader.SubscribeSnapshot(request, render,
        new SnapshotSubscriptionOptions { EmitInitial = true, MaxRateHz = 10 });
}
```

Keep the handle and dispose it during mod unload or when replacing the subscription. Callbacks run on Unity `Update` by default. Keep callbacks short and await asynchronous reads outside the callback. Set `Thread = CallbackThread.Background` to dispatch on a worker thread and marshal any Unity work back to the main thread.

Event subscriptions start with changes after registration. A filter can match an event's initiator or recipient. Apply an `Upsert` by `(SessionId, SequenceIndex)`, use `Revision` to distinguish updates to the same event, and remove the entry on `RemovedFromScope`. Check `GetDiagnostics()` for overflow and disable reasons. If `RequiresResync` is set, rebuild from a fresh view and re-establish delivery. Three consecutive callback exceptions or three consecutive Unity callbacks exceeding the 2 ms soft budget disable that subscription.

## Read consistent history

Call `OpenReadView()` to freeze a revision of a ready session. Use the same `ReadView` with `ReadSnapshotAtAsync`, `ReadFramesAsync`, or `ReadEventsAsync` to combine data without mixing revisions. `ReadView.Through` and `ReadPage<T>.Through` identify the upper bound. A view lasts up to 30 seconds and can be evicted earlier.

- For frame changes, use `FrameStream.Changes`. Apply `Append` as a new tick and `ReplaceTail` as a replacement for the revision named by `ReplacesRevision`. Use `MissingTicksBefore` to account for gaps.
- For a bounded range, use `FrameStream.Window` with inclusive `FromTick` and `ToTick`. `Stride` accepts 1–1000 and selects every nth tick after replacements are collapsed. Frame and event queries both default to 64 items per page and accept up to 256. Read historic view metadata with `ReadSnapshotAtAsync`.
- For events, read `EventStream.Snapshot` to initialize the logical event state. Use its final `ResumeCursor` with `EventStream.Updates` on a fresh view and keep the same filter.
- Use `NextCursor` with the original view to continue a page sequence. Use a final `ResumeCursor`, when supplied, with a fresh view of the same session to read subsequent changes. Save a checkpoint only after applying the page. An empty filtered page can still have `HasMore = true`.

If a read fails, inspect `LensReadException.Failure`. Wait for capture on `Unavailable` or `NoSession`. On `SessionChanged`, discard the old session's cursors and start from the new session. On `CursorExpired`, open a fresh view and use an applicable resume cursor or rebuild from a new snapshot. On `InvalidCursor`, check the view, query mode, and filter. On `Busy`, retry asynchronously after outstanding work has drained. Pass a cancellation token for work tied to mod or session lifetime.

[History and event contracts](../../src/FMMatchLens.Contracts/History.cs)

## Read completed archives

When the provider advertises `LensCapabilities.Archives` and implements `IArchiveReader`, use `ListArchivesAsync(new ArchiveFilter(...))` to filter by season, scope, competition, dates, or search terms. `Page` starts at zero and `PageSize` accepts 1–200, defaulting to 50. Each item supplies an opaque `Id` for `ReadArchivePreviewAsync` and `ReadArchiveEventsAsync`. Previews provide home and away statistics and the player of the match when available. Read event pages starting at offset zero and follow `NextOffset` until null.

The catalog can use completed files when SQLite is disabled. `ArchiveList.Indexed` reports whether the database is available. An archive removed after listing can return `ArchiveNotFound`. If a legacy reference is ambiguous, refresh the list and use the matching entry's `Id`.

[Archive contract](../../src/FMMatchLens.Contracts/Archives.cs)
