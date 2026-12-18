using FMMatchLens.Plugin.Diagnostics;
using FMMatchLens.Plugin.Persistence;
using FMMatchLens.Plugin.Services;

internal static class DatabaseStartupChecks
{
    internal static async Task Run(string root)
    {
        void Check(bool condition, string message) { if (!condition) throw new Exception(message); }
        using (var disabled = new MatchArchiveStore(Path.Combine(root, "disabled", "matches")))
            Check(disabled.DatabaseStartupStatus == new StartupCheck(StartupStatus.Skipped, StartupReason.DatabaseDisabled), "Disabled database is explicitly skipped");

        async Task<StartupCheck> Wait(ArchiveDatabaseHost host)
        {
            var deadline = DateTime.UtcNow.AddSeconds(15);
            while (host.StartupStatus.Status == StartupStatus.Pending)
            {
                if (DateTime.UtcNow >= deadline) throw new TimeoutException("Database startup did not finish");
                await Task.Delay(20);
            }
            return host.StartupStatus;
        }

        var matches = Path.Combine(root, "enabled", "matches");
        Directory.CreateDirectory(matches);
        using (var host = new ArchiveDatabaseHost(matches))
        {
            Check(host.StartupStatus.Reason == StartupReason.RequiresHook, "Deferred database waits for capture startup");
            host.Start();
            Check((await Wait(host)).Status == StartupStatus.Passed, "Empty library completes startup");
            Check(host.StartupDetails["backup"].Status == StartupStatus.Skipped, "New database needs no upgrade backup");
            Check(host.StartupDetails.Where(p => p.Key != "backup").All(p => p.Value.Status == StartupStatus.Passed), "All database startup steps complete");
            var completedSteps = host.StartupDetails;
            host.Database!.RequestScan();
            Check(host.StartupStatus.Status == StartupStatus.Passed, "Later refresh does not reset startup");
            Check(host.StartupDetails.All(p => p.Value == completedSteps[p.Key]), "Periodic scan preserves startup detail results");
        }

        // Per-file indexing failures do not prevent the scan from finishing.
        File.WriteAllText(Path.Combine(matches, "broken.fmlens"), "invalid archive");
        using (var host = new ArchiveDatabaseHost(matches))
        {
            host.Start();
            Check((await Wait(host)).Status == StartupStatus.Passed, "File index errors do not fail database startup");
        }

        var failed = Path.Combine(root, "failed", "matches");
        Directory.CreateDirectory(failed);
        Directory.CreateDirectory(Path.Combine(root, "failed", "db.sqlite"));
        using (var host = new ArchiveDatabaseHost(failed))
        {
            host.Start();
            Check(await Wait(host) == new StartupCheck(StartupStatus.Failed, StartupReason.DatabaseFailed), "Database open failure is reported");
            Check(host.StartupDetails["open"].Status == StartupStatus.Failed, "Database reports which step failed");
            Check(host.StartupDetails.Where(p => p.Key != "open").All(p => p.Value.Status == StartupStatus.Blocked), "Later steps are blocked after an open failure");
        }
    }
}
