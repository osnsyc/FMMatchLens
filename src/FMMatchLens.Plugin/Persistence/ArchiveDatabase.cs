using System.Text.Json;
using System.Diagnostics;
using FMMatchLens.Plugin.Persistence.Indexing;
using FMMatchLens.Plugin.Persistence.Preferences;
using FMMatchLens.Plugin.Persistence.Queries;
namespace FMMatchLens.Plugin.Persistence;

/// <summary>Shared lifetime and compatibility facade for archive consumers.</summary>
internal sealed class ArchiveDatabase : IDisposable
{
    internal static JsonSerializerOptions Json => DatabaseJson.Options;
    private readonly ArchiveIndexCoordinator _indexing;
    private readonly MatchLibraryQueries _queries;
    private readonly LibraryPreferencesStore _preferences;
    public ArchiveDatabase(string root, DateTime? startupTimeUtc = null)
    {
        var startup = startupTimeUtc ?? DateTime.UtcNow;
        var started = Stopwatch.GetTimestamp();
        var allocatedBefore = GC.GetAllocatedBytesForCurrentThread();
        var diagnostics = new DatabaseDiagnostics();
        var connections = new SqliteConnectionFactory(new DatabaseOptions(root));
        new DatabaseInitializer(connections).Initialize();
        _queries = new MatchLibraryQueries(connections);
        _preferences = new LibraryPreferencesStore(connections);
        diagnostics.Initialized(started, allocatedBefore);
        _indexing = new ArchiveIndexCoordinator(connections, diagnostics, startup);
    }
    public object Status => _indexing.Status;
    public long RequestScan() => _indexing.RequestScan();
    public void Notify(string path, ArchiveEventSnapshot? events = null) => _indexing.Notify(path, events);
    internal FMMatchLens.Plugin.Services.MatchArchiveSummary? Get(string id) => _queries.Get(id);
    public string? FindPath(string id) => _queries.FindPath(id);
    public JsonElement? Preview(string id) => _queries.Preview(id);
    internal Dictionary<string, (Services.MatchArchiveSummary Summary, long Modified, string Search)> Catalog() => _queries.Catalog();
    internal List<Domain.NativeMomentumEventData>? EventPage(string reference, long size, long modified, int offset, int count) =>
        _queries.EventPage(reference, size, modified, offset, count);
    public LibraryPage Query(LibraryQuery query) => _queries.Query(query);
    public void SavePreferences(LibraryPreferences preferences) => _preferences.SavePreferences(preferences);
    public void Dispose() => _indexing.Dispose();
}
