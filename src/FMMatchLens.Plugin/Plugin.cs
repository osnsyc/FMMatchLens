extern alias unity;
using BepInEx;
using BepInEx.Logging;
using BepInEx.Unity.IL2CPP;
using FMMatchLens.Plugin.Diagnostics;
using FMMatchLens.Plugin.Memory;
using FMMatchLens.Plugin.Services;
using FMMatchLens.Plugin.Sdk;
using FMMatchLens.Plugin.Queries;
using FMMatchLens.Plugin.Api.V1;
using FMMatchLens.Contracts;
using System.Runtime.Loader;
using System.Threading;

namespace FMMatchLens.Plugin;

[BepInPlugin(ProjectMetadata.PluginId, ProjectMetadata.Name, ProjectMetadata.Version)]
public sealed class Plugin : BasePlugin
{
    private MatchQueryService? _queries;
    private LensProvider? _provider;
    private SdkUpdatePump? _sdkPump;
    private readonly object _hookGate = new();
    private readonly StartupDiagnostics _startup = new();
    private LocalApiServer? _apiServer;
    private GameMatchTickHook? _gameMatchTickHook;
    private MatchArchiveStore? _archiveStore;
    private GameGraphicsResolver? _graphicsAssets;
    private GraphicsPump? _graphicsPump;
    private Timer? _hookRetryTimer;
    private HookInstallPump? _hookInstallPump;
    private MemoryUsageMonitor? _memoryUsageMonitor;
    private int _isInstallingHook;

    internal static ManualLogSource PluginLog { get; private set; } = null!;

    public override void Load()
    {
        PluginLog = Log;
        var options = new PluginOptions(Config);
        var logModeValid = PluginLogger.Configure(options.LogMode.Value);
        var captureOptions = options.GetCaptureOptions();
        _startup.SetConfiguration(new(
            PluginLogger.Mode,
            captureOptions.CaptureNonLiveMatches,
            captureOptions.CaptureNonFirstTeams,
            captureOptions.CaptureDetailedMatches,
            options.EnableSqliteDatabase.Value), logModeValid);
        if (!logModeValid)
        {
            PluginLogger.Warning(
                $"Unknown logging mode '{options.LogMode.Value}'; falling back to release. " +
                "Use 'release' or 'debug' in com.fmmatchlens.plugin.cfg.");
        }
        ArchiveDiagnostics.Configure(PluginLogger.Debug, PluginLogger.Warning, PluginLogger.Info);
        _memoryUsageMonitor = new MemoryUsageMonitor(PluginLogger.Info);

        PluginLogger.Info(
            $"{ProjectMetadata.Name} {ProjectMetadata.Version} loaded " +
            $"for {ProjectMetadata.GameName} {ProjectMetadata.GameVersion} (log mode: {PluginLogger.Mode}).");

        var dataPath = Path.Combine(Paths.PluginPath, "FMMatchLens", "data");
        var archiveOptions = options.GetArchiveWriteOptions();
        _archiveStore = new MatchArchiveStore(Path.Combine(dataPath, "matches"), archiveOptions,
            options.EnableSqliteDatabase.Value, captureScouting: AttributeRangeCapture.TryEnqueue);
        _archiveStore.RecoverPendingCompletions();
        PluginLogger.Info($"Archive writer compression: {archiveOptions.Compression}, chunk ticks: {archiveOptions.ChunkTicks}.");
        _graphicsAssets = new GameGraphicsResolver(GameGraphicsLookup.Resolve);
        var realtimeTimeline = new RealtimeMatchTimeline(_archiveStore, _graphicsAssets, publishReads: options.EnableSdk.Value ||
            options.EnableHttp.Value);
        if (realtimeTimeline.Reads is { } source) _queries = new(source, LensAvailability.Pending);
        long nextGraphicsRefresh = 0;
        long nextPortraitCheck = 0;
        var portraitCheckComplete = false;
        GraphicsPump.Step = () =>
        {
            var now = Environment.TickCount64;
            if (!portraitCheckComplete && now >= nextPortraitCheck)
            {
                nextPortraitCheck = now + 1_000;
                portraitCheckComplete = GameGraphicsLookup.CheckPortraitAvailability(_startup);
            }

            _graphicsAssets.Pump();
            AttributeRangeCapture.Pump();
            if (Environment.TickCount64 < nextGraphicsRefresh) return;
            nextGraphicsRefresh = Environment.TickCount64 + 500;
            realtimeTimeline.RefreshAssetPaths();
        };
        try
        {
            _graphicsPump = AddComponent<GraphicsPump>();
        }
        catch (Exception ex)
        {
            GraphicsPump.Step = null;
            _startup.SetPortraits(StartupStatus.Failed, StartupReason.PortraitApiUnavailable);
            PluginLogger.Warning($"Unable to start the graphics lookup pump: {ex}");
        }

        if (options.EnableSdk.Value && realtimeTimeline.Reads is { } reads)
        {
            try
            {
                var contracts = typeof(LensApi).Assembly;
                foreach (var assembly in AppDomain.CurrentDomain.GetAssemblies()
                             .Where(a => a != contracts && a.GetName().Name == contracts.GetName().Name))
                    PluginLogger.Warning($"Duplicate SDK Contracts {assembly.GetName().Version} in {AssemblyLoadContext.GetLoadContext(assembly)}.");
                if (contracts.GetName().Version?.Major != LensApi.MajorVersion)
                    throw new InvalidOperationException("Incompatible Contracts major version.");
                _provider = new LensProvider(reads, disabled: options.DisabledModules.Value, queries: _queries,
                    catalog: _archiveStore.Catalog);
                _sdkPump = AddComponent<SdkUpdatePump>();
                SdkUpdatePump.Step = _provider.Pump;
                _provider.Register();
            }
            catch (Exception ex)
            {
                StopSdk();
                PluginLogger.Warning($"SDK disabled: {ex.Message}");
            }
        }
        if (options.EnableHttp.Value)
        {
            _apiServer = new LocalApiServer(realtimeTimeline, _archiveStore, _graphicsAssets,
                PluginLogger.Info, PluginLogger.Warning,
                queries: _queries, startup: _startup);
            try { _apiServer.Start(); }
            catch (Exception ex)
            {
                _apiServer.Dispose();
                _apiServer = null;
                PluginLogger.Warning($"Dashboard listener unavailable. Capture will continue: {ex.Message}");
            }
        }
        _gameMatchTickHook = new GameMatchTickHook(realtimeTimeline, _startup, captureOptions);
        PluginLogger.Info($"Match capture options: {captureOptions}; realtime dashboard uses live paired instances.");
        var stableSeconds = options.MainMenuStableSeconds.Value;
        if (stableSeconds > 0)
        {
            WaitForMainMenu(stableSeconds);
        }
        else if (!TryFinishHookInstallation(logModuleNotLoaded: true))
        {
            PluginLogger.Info("GAME_MATCH tick hook will retry while game_plugin.dll build detection is pending.");
            _hookRetryTimer = new Timer(
                _ => TryInstallGameMatchTickHook(),
                null,
                TimeSpan.FromSeconds(1),
                TimeSpan.FromSeconds(1));
        }
    }

    private void WaitForMainMenu(int seconds)
    {
        var gate = new MainMenuHookGate(seconds, GameMatchTickHook.CreateModuleProbe(), PluginLogger.Info);
        try
        {
            _hookInstallPump = AddComponent<HookInstallPump>();
            HookInstallPump.Step = () => UpdateHookInstallation(gate);
            PluginLogger.Info($"GAME_MATCH deferred hook scheduled on Unity Update with a {seconds}s main menu delay.");
        }
        catch (Exception ex)
        {
            PluginLogger.Warning($"GAME_MATCH deferred hook could not start the Unity Update pump: {ex}");
            FailDeferredInstallation();
        }
    }

    private void UpdateHookInstallation(MainMenuHookGate gate)
    {
        lock (_hookGate)
        {
            if (_hookInstallPump is null) return;
            try
            {
                if (!gate.Ready(Environment.TickCount64)) return;
                PluginLogger.Info("GAME_MATCH deferred hook main menu window satisfied. Installing on Unity Update.");
                if (!TryFinishHookInstallation(logModuleNotLoaded: false)) return;
            }
            catch (Exception ex)
            {
                PluginLogger.Warning($"GAME_MATCH deferred hook failed on Unity Update: {ex}");
                FailDeferredInstallation();
                return;
            }
            StopHookInstallPump();
        }
    }

    private void FailDeferredInstallation()
    {
        // Missing UI bindings or an unavailable Update pump must never trigger an early install.
        _startup.SetHook(StartupStatus.Failed, StartupReason.HookInstallFailed);
        _queries?.SetAvailability(LensAvailability.Unavailable);
        StopHookInstallPump();
    }

    private void StopHookInstallPump()
    {
        HookInstallPump.Step = null;
        var pump = _hookInstallPump;
        _hookInstallPump = null;
        if (pump is not null) unity::UnityEngine.Object.Destroy(pump);
    }

    // Only a missing game module permits another attempt, regardless of the scheduler.
    private bool TryFinishHookInstallation(bool logModuleNotLoaded)
    {
        if (_gameMatchTickHook is null) return true;
        if (_gameMatchTickHook.Start(logModuleNotLoaded))
        {
            _queries?.SetAvailability(LensAvailability.Ready);
            _archiveStore?.StartDatabase();
        }
        else
        {
            if (_gameMatchTickHook.ShouldRetry) return false;
            _queries?.SetAvailability(LensAvailability.Unavailable);
        }
        return true;
    }

    public override bool Unload()
    {
        _memoryUsageMonitor?.Dispose();
        _memoryUsageMonitor = null;
        _hookRetryTimer?.Dispose();
        _hookRetryTimer = null;
        lock (_hookGate)
        {
            StopHookInstallPump();
            StopSdk();
            _apiServer?.Stop();
            _gameMatchTickHook?.Stop();
            _gameMatchTickHook = null;
            _queries?.Close();
            _queries = null;
        }
        GraphicsPump.Step = null;
        AttributeRangeCapture.Stop();
        if (_graphicsPump is not null) unity::UnityEngine.Object.Destroy(_graphicsPump);
        _graphicsPump = null;
        _graphicsAssets?.Dispose();
        _archiveStore?.Dispose();
        PluginLogger.Info($"{ProjectMetadata.Name} stopped.");
        return true;
    }

    private void StopSdk()
    {
        _provider?.Dispose();
        _provider = null;
        SdkUpdatePump.Step = null;
        if (_sdkPump is not null) unity::UnityEngine.Object.Destroy(_sdkPump);
        _sdkPump = null;
    }

    private void TryInstallGameMatchTickHook()
    {
        lock (_hookGate) RetryHook();
    }

    private void RetryHook()
    {
        if (_gameMatchTickHook is null || _gameMatchTickHook.IsStarted)
        {
            if (_gameMatchTickHook?.IsStarted == true) _archiveStore?.StartDatabase();
            _hookRetryTimer?.Dispose();
            _hookRetryTimer = null;
            return;
        }

        if (Interlocked.Exchange(ref _isInstallingHook, 1) == 1)
        {
            return;
        }

        try
        {
            if (TryFinishHookInstallation(logModuleNotLoaded: false))
            {
                _hookRetryTimer?.Dispose();
                _hookRetryTimer = null;
            }
        }
        catch (Exception ex)
        {
            PluginLogger.Warning($"GAME_MATCH tick hook retry failed: {ex.Message}");
        }
        finally
        {
            Interlocked.Exchange(ref _isInstallingHook, 0);
        }
    }

}
