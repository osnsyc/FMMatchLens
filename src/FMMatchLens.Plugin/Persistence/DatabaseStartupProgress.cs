using FMMatchLens.Plugin.Diagnostics;

namespace FMMatchLens.Plugin.Persistence;

internal sealed class DatabaseStartupProgress
{
    private readonly object _gate = new();
    private readonly Dictionary<string, StartupCheck> _steps = new()
    {
        ["open"] = new(StartupStatus.Pending),
        ["backup"] = new(StartupStatus.Pending),
        ["migration"] = new(StartupStatus.Pending),
        ["indexing"] = new(StartupStatus.Pending),
        ["cleanup"] = new(StartupStatus.Pending)
    };
    private string? _active;
    internal IReadOnlyDictionary<string, StartupCheck> Snapshot
    {
        get { lock (_gate) return new Dictionary<string, StartupCheck>(_steps); }
    }
    internal void Begin(string step)
    {
        lock (_gate)
        {
            _active = step;
            foreach (var key in _steps.Keys.ToArray())
                if (_steps[key].Status == StartupStatus.Blocked) _steps[key] = new(StartupStatus.Pending);
            _steps[step] = new(StartupStatus.Pending, StartupReason.DatabaseProcessing);
        }
    }
    internal void Complete(string step, bool skipped = false)
    {
        lock (_gate)
        {
            _steps[step] = new(skipped ? StartupStatus.Skipped : StartupStatus.Passed);
            _active = null;
        }
    }
    internal void Fail()
    {
        lock (_gate)
        {
            if (_active is not null) _steps[_active] = new(StartupStatus.Failed, StartupReason.DatabaseFailed);
            foreach (var key in _steps.Keys.ToArray())
                if (_steps[key].Status == StartupStatus.Pending) _steps[key] = new(StartupStatus.Blocked, StartupReason.DatabaseFailed);
            _active = null;
        }
    }
}
