namespace FMMatchLens.Plugin.Persistence;

internal sealed class DatabaseOptions
{
    public string ArchiveRoot { get; }
    public string DataRoot { get; }
    public string DatabasePath => Path.Combine(DataRoot, "db.sqlite");
    public int BusyTimeoutSeconds { get; init; } = 5;
    public TimeSpan ReconcileInterval { get; init; } = TimeSpan.FromSeconds(30);

    public DatabaseOptions(string archiveRoot)
    {
        ArchiveRoot = Path.GetFullPath(archiveRoot);
        DataRoot = Directory.GetParent(ArchiveRoot)?.FullName
            ?? throw new ArgumentException("Archive directory must have a parent data directory.", nameof(archiveRoot));
    }
}
