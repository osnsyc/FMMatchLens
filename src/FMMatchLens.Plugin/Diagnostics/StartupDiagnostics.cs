namespace FMMatchLens.Plugin.Diagnostics;

internal enum StartupStatus { Pending, Passed, Failed, Skipped, Warning, Blocked }

internal enum StartupReason
{
    LogModeFallback,
    WaitingForGame,
    UnsupportedPlatform,
    UnsupportedGame,
    GameBuildReadFailed,
    HookInstallFailed,
    RequiresHook,
    DetailedCaptureDisabled,
    StagesWindowsOnly,
    StageResolutionFailed,
    StageInstallFailed,
    WaitingForGraphics,
    PortraitApiUnavailable,
    DatabaseDisabled,
    DatabaseProcessing,
    DatabaseFailed
}

internal sealed record StartupCheck(StartupStatus Status, StartupReason? Reason = null);
internal sealed record StartupConfiguration(
    string LogMode,
    bool CaptureNonLiveMatches,
    bool CaptureNonFirstTeams,
    bool CaptureDetailedMatches,
    bool EnableSqliteDatabase);

internal sealed record StartupSnapshot(
    StartupCheck Configuration,
    StartupCheck Hook,
    StartupCheck Stages,
    StartupCheck Portraits,
    StartupConfiguration? Settings)
{
    public StartupCheck? Database { get; init; }
    public IReadOnlyDictionary<string, StartupCheck>? DatabaseDetails { get; init; }
}

internal sealed class StartupDiagnostics
{
    private readonly object _gate = new();
    private StartupSnapshot _snapshot = new(
        new(StartupStatus.Pending),
        new(StartupStatus.Pending, StartupReason.WaitingForGame),
        new(StartupStatus.Pending),
        new(StartupStatus.Pending, StartupReason.WaitingForGraphics),
        null);

    public StartupSnapshot Snapshot => Volatile.Read(ref _snapshot);

    public void SetConfiguration(StartupConfiguration settings, bool logModeValid)
    {
        lock (_gate)
        {
            var stages = settings.CaptureDetailedMatches
                ? _snapshot.Stages
                : new StartupCheck(StartupStatus.Skipped, StartupReason.DetailedCaptureDisabled);

            Update(_snapshot with
            {
                Settings = settings,
                Configuration = logModeValid
                    ? new(StartupStatus.Passed)
                    : new(StartupStatus.Warning, StartupReason.LogModeFallback),
                Stages = stages
            });
        }
    }

    public void SetHook(StartupStatus status, StartupReason? reason = null)
    {
        lock (_gate)
        {
            var stages = _snapshot.Stages;
            if (stages.Status == StartupStatus.Pending && status == StartupStatus.Failed)
                stages = new(StartupStatus.Blocked, StartupReason.RequiresHook);
            else if (stages.Status == StartupStatus.Blocked && status == StartupStatus.Pending)
                stages = new(StartupStatus.Pending);

            Update(_snapshot with { Hook = new(status, reason), Stages = stages });
        }
    }

    public void SetStages(StartupStatus status, StartupReason? reason = null)
    {
        lock (_gate) Update(_snapshot with { Stages = new(status, reason) });
    }

    public void SetPortraits(StartupStatus status, StartupReason? reason = null)
    {
        lock (_gate) Update(_snapshot with { Portraits = new(status, reason) });
    }

    private void Update(StartupSnapshot next)
    {
        if (next != _snapshot) Volatile.Write(ref _snapshot, next);
    }
}
