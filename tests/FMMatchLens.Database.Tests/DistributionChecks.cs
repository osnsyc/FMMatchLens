using System.Reflection;
using System.Runtime.Loader;

internal static class DistributionChecks
{
    internal static async Task Run(string directory)
    {
        directory = Path.GetFullPath(directory);
        var expected = new[] { "FMMatchLens.Plugin.dll", "FMMatchLens.Contracts.dll", "Microsoft.Data.Sqlite.dll", "SQLitePCLRaw.core.dll",
            "SQLitePCLRaw.provider.e_sqlite3.dll", "SQLitePCLRaw.batteries_v2.dll",
            "native/win-x64/e_sqlite3.dll" };
        var actual = Directory.GetFiles(directory, "*", SearchOption.AllDirectories)
            .Select(p => Path.GetRelativePath(directory, p).Replace(Path.DirectorySeparatorChar, '/'));
        if (!expected.Order().SequenceEqual(actual.Order())) throw new Exception("Distribution file layout differs from the seven-file manifest.");
        var context = new AssemblyLoadContext("FMMatchLens-distribution-smoke", isCollectible: true);
        context.Resolving += (_, name) => File.Exists(Path.Combine(directory, name.Name + ".dll"))
            ? context.LoadFromAssemblyPath(Path.Combine(directory, name.Name + ".dll")) : null;
        var root = Directory.CreateTempSubdirectory("fmmatchlens-distribution-").FullName;
        try
        {
            var assembly = context.LoadFromAssemblyPath(Path.Combine(directory, "FMMatchLens.Plugin.dll"));
            var reference = assembly.GetReferencedAssemblies().Single(a => a.Name == "FMMatchLens.Contracts");
            var contracts = context.LoadFromAssemblyPath(Path.Combine(directory, "FMMatchLens.Contracts.dll"));
            if (contracts.GetName().Version != reference.Version || context.LoadFromAssemblyName(reference) != contracts ||
                contracts.GetType("FMMatchLens.Contracts.LensApi") is null)
                throw new Exception("Staged plugin cannot resolve the bundled Contracts assembly.");
            var type = assembly.GetType("FMMatchLens.Plugin.Persistence.ArchiveDatabase", throwOnError: true)!;
            // Reflection requires the optional startup timestamp to be supplied explicitly.
            using var database = (IDisposable)Activator.CreateInstance(type, Path.Combine(root, "matches"), null)!;
            var deadline = DateTime.UtcNow.AddSeconds(15);
            while (true)
            {
                var status = type.GetProperty("Status")!.GetValue(database)!;
                if (status.GetType().GetProperty("lastError")!.GetValue(status) is string error) throw new Exception(error);
                if (!(bool)status.GetType().GetProperty("indexing")!.GetValue(status)!) break;
                if (DateTime.UtcNow > deadline) throw new TimeoutException("Staged database initialization timed out.");
                await Task.Delay(25);
            }
            if (!File.Exists(Path.Combine(root, "db.sqlite"))) throw new Exception("Staged database failed to create SQLite database.");
            Console.WriteLine("Distribution layout and isolated native SQLite loading passed.");
        }
        finally { context.Unload(); Directory.Delete(root, recursive: true); }
    }
}
