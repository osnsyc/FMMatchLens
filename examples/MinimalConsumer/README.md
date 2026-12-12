# BepInEx 6 IL2CPP scoreboard example

1. Install the complete host plugin, set `Enabled = true` under `[Sdk]` in `BepInEx/config/com.fmmatchlens.plugin.cfg`, and restart the game. If you only use mods, you can set `Enabled = false` under `[Http]`.
2. From the repository root, run `./.github/scripts/prepare-plugin-dependencies.ps1` and `dotnet build examples/MinimalConsumer -c Release`. Copy only the generated `MinimalConsumer.dll` into your BepInEx plugin directory. The host supplies the single runtime copy of Contracts.
3. Wait for a match to start and check the scores in the log. The last frame remains readable after the match ends. Rebuild local state using `SessionId` when switching matches. The example rediscovers the provider after the host is unloaded and reloaded.

This example has a hard dependency on the host. Plugins with a soft dependency should isolate code referencing Contracts in a separate bridge assembly and load it only after checking that the host and a compatible Contracts major version are present. Callbacks run on Unity Update by default; avoid blocking or synchronously waiting for asynchronous tasks. Hot snapshots can be read from other managed threads. Positions are in meters, missing positions are null, and negative player IDs are valid only within the current match.
