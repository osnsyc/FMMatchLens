using BepInEx.Configuration;
using FMMatchLens.Contracts;
using FMMatchLens.Plugin.Memory;

namespace FMMatchLens.Plugin.Services;

internal sealed class PluginOptions
{
    public PluginOptions(ConfigFile config)
    {
        EnableCatalog = config.Bind("V1", "Catalog", true, "Expose the shared archive catalog over HTTP.");
        EnableV1Analysis = config.Bind("V1", "Analysis", true, "Advertise the page-local analysis frame codec.");
        EnableV1WebSockets = config.Bind("V1", "WebSockets", true, "Allow v1 WebSocket subscriptions.");
        EnableV1 = config.Bind("V1", "Enabled", false, "Enable the v1 preview on the HTTP listener. Restart required.");
        AllowLegacy = config.Bind("V1", "AllowLegacy", true, "Keep the legacy HTTP and WebSocket routes when v1 is enabled.");
        DisabledModules = config.Bind("Sdk", "DisabledModules", LensCapabilities.None,
            "Optional modules to disable, comma separated. Summary and Motion form the core and remain enabled.");
        EnableSdk = config.Bind("Sdk", "Enabled", false,
            "Expose the experimental managed v1 read-only provider to installed mods. Restart required.");
        EnableHttp = config.Bind("Http", "Enabled", true,
            "Start the dashboard HTTP and WebSocket listener. Independent of the SDK. Restart required.");
        EnableSqliteDatabase = config.Bind("Archive", "EnableSqliteDatabase", false,
            "Restart required. Enable the shared SQLite archive database and server-side Match Library search. Initialization runs in the background after capture-hook installation; scans incrementally index new/changed .fmlens files across restarts.");
        CaptureNonFirstTeams = config.Bind("Capture", "CaptureNonFirstTeams", false,
            "Restart required. Allow non-live matches where both teams are non-first teams, including reserves/youth. Applies to mode 0 and mode 1; mode 1 also requires CaptureDetailedMatches. Mode 0 is independent of CaptureNonLiveMatches. Live paired capture always remains enabled.");
        CaptureNonLiveMatches = config.Bind("Capture", "CaptureNonLiveMatches", false,
            "Restart required. Additionally archive native mode 0 matches with at least one first team outside live paired capture: holiday, quick skips and upcoming opponents. Mode 0 matches where both teams are non-first teams use CaptureNonFirstTeams.");
        CaptureDetailedMatches = config.Bind("Capture", "CaptureDetailedMatches", false,
            "Restart required. Additionally archive native mode 1 matches from competitions simulated at full detail. Matches where both teams are non-first teams also require CaptureNonFirstTeams. Independent of CaptureNonLiveMatches. Requires Windows x64 and validated stage signatures inside an identified advance function.");
        LogMode = config.Bind(
            "Logging",
            "Mode",
            "release",
            "Log output mode: release writes startup/archive notices, memory threshold notifications and warnings/errors; debug additionally collects capture diagnostics and writes detailed logs and capture.json files.");

        ArchiveCompression = config.Bind(
            "Archive",
            "Compression",
            "Fast",
            "Archive chunk compression: None or Fast (independent zlib-wrapped Deflate chunks).");

        ArchiveChunkTicks = config.Bind(
            "Archive",
            "ChunkTicks",
            2_400,
            "Maximum number of captured ticks in each independently recoverable archive chunk. At 4 ticks per second, this is about 10 in-game minutes.");

        ArchiveMaxChunkLatencyMs = config.Bind(
            "Archive",
            "MaxChunkLatencyMs",
            60_000,
            "Maximum time before a partial archive chunk is submitted to the background writer. At 60 seconds, the tick limit normally seals the chunk first.");

        ArchiveQueueCapacity = config.Bind(
            "Archive",
            "QueueCapacity",
            8,
            "Bounded archive writer queue capacity. A sustained overflow stops the current archive explicitly.");
    }

    public ConfigEntry<bool> EnableCatalog { get; }
    public ConfigEntry<bool> EnableV1Analysis { get; }
    public ConfigEntry<bool> EnableV1WebSockets { get; }
    public ConfigEntry<bool> EnableV1 { get; }
    public ConfigEntry<bool> AllowLegacy { get; }
    public ConfigEntry<LensCapabilities> DisabledModules { get; }
    public ConfigEntry<bool> EnableSdk { get; }
    public ConfigEntry<bool> EnableHttp { get; }
    public ConfigEntry<string> LogMode { get; }
    public ConfigEntry<bool> EnableSqliteDatabase { get; }
    public ConfigEntry<bool> CaptureNonFirstTeams { get; }
    public ConfigEntry<bool> CaptureNonLiveMatches { get; }
    public ConfigEntry<bool> CaptureDetailedMatches { get; }
    public MatchCaptureOptions GetCaptureOptions() => new(CaptureNonFirstTeams.Value, CaptureNonLiveMatches.Value, CaptureDetailedMatches.Value);

    public ConfigEntry<string> ArchiveCompression { get; }

    public ConfigEntry<int> ArchiveChunkTicks { get; }

    public ConfigEntry<int> ArchiveMaxChunkLatencyMs { get; }

    public ConfigEntry<int> ArchiveQueueCapacity { get; }

    public ArchiveWriteOptions GetArchiveWriteOptions()
    {
        var compression = string.Equals(ArchiveCompression.Value, "None", StringComparison.OrdinalIgnoreCase)
            ? global::FMMatchLens.Plugin.Services.ArchiveCompression.None
            : global::FMMatchLens.Plugin.Services.ArchiveCompression.Deflate;
        return new ArchiveWriteOptions(
            compression,
            Math.Clamp(ArchiveChunkTicks.Value, 1, 4_096),
            Math.Clamp(ArchiveMaxChunkLatencyMs.Value, 100, 60_000),
            Math.Clamp(ArchiveQueueCapacity.Value, 1, 64));
    }
}
