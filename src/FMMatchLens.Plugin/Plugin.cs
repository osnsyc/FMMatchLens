extern alias unity;
using BepInEx;
using BepInEx.Logging;
using BepInEx.Unity.IL2CPP;
using FMMatchLens.Plugin.Diagnostics;
using FMMatchLens.Plugin.Memory;
using FMMatchLens.Plugin.Services;
using System.Threading;

namespace FMMatchLens.Plugin;

[BepInPlugin(ProjectMetadata.PluginId, ProjectMetadata.Name, ProjectMetadata.Version)]
public sealed class Plugin : BasePlugin
{
    private LocalApiServer? _apiServer;
    private GameMatchTickHook? _gameMatchTickHook;
    private MatchArchiveStore? _archiveStore;
    private GameGraphicsResolver? _graphicsAssets;
    private GraphicsPump? _graphicsPump;
    private Timer? _hookRetryTimer;
    private MemoryUsageMonitor? _memoryUsageMonitor;
    private int _isInstallingHook;

    internal static ManualLogSource PluginLog { get; private set; } = null!;

    public override void Load()
    {
        PluginLog = Log;
        var options = new PluginOptions(Config);
        if (!PluginLogger.Configure(options.LogMode.Value))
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
        _archiveStore = new MatchArchiveStore(Path.Combine(dataPath, "matches"), archiveOptions, options.EnableSqliteDatabase.Value);
        PluginLogger.Info($"Archive writer compression: {archiveOptions.Compression}, chunk ticks: {archiveOptions.ChunkTicks}.");
        _graphicsAssets = new GameGraphicsResolver(GameGraphicsLookup.Resolve);
        var realtimeTimeline = new RealtimeMatchTimeline(_archiveStore, _graphicsAssets);
        long nextGraphicsRefresh = 0;
        GraphicsPump.Step = () =>
        {
            _graphicsAssets.Pump();
            if (Environment.TickCount64 < nextGraphicsRefresh) return;
            nextGraphicsRefresh = Environment.TickCount64 + 500;
            realtimeTimeline.RefreshAssetPaths();
        };
        _graphicsPump = AddComponent<GraphicsPump>();

        _apiServer = new LocalApiServer(realtimeTimeline, _archiveStore, _graphicsAssets, PluginLogger.Info, PluginLogger.Warning);

        _apiServer.Start();
        _gameMatchTickHook = new GameMatchTickHook(realtimeTimeline, options.GetCaptureOptions());
        PluginLogger.Info($"Match capture options: {options.GetCaptureOptions()}; realtime dashboard uses live paired instances.");
        if (_gameMatchTickHook.Start())
        {
            _archiveStore.StartDatabase();
        }
        else
        {
            if (_gameMatchTickHook.ShouldRetry)
            {
                PluginLogger.Info("GAME_MATCH tick hook will retry while game_plugin.dll build detection is pending.");
                _hookRetryTimer = new Timer(
                    _ => TryInstallGameMatchTickHook(),
                    null,
                    TimeSpan.FromSeconds(1),
                    TimeSpan.FromSeconds(1));
            }
        }
    }

    public override bool Unload()
    {
        _memoryUsageMonitor?.Dispose();
        _memoryUsageMonitor = null;
        _hookRetryTimer?.Dispose();
        _hookRetryTimer = null;
        _gameMatchTickHook?.Stop();
        GraphicsPump.Step = null;
        if (_graphicsPump is not null) unity::UnityEngine.Object.Destroy(_graphicsPump);
        _graphicsPump = null;
        _graphicsAssets?.Dispose();
        _apiServer?.Stop();
        _archiveStore?.Dispose();
        PluginLogger.Info($"{ProjectMetadata.Name} stopped.");
        return true;
    }

    private void TryInstallGameMatchTickHook()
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
            if (_gameMatchTickHook.Start(false))
            {
                _archiveStore?.StartDatabase();
                _hookRetryTimer?.Dispose();
                _hookRetryTimer = null;
            }
            else if (!_gameMatchTickHook.ShouldRetry)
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
