using System.Text.Json;
using FMMatchLens.Contracts;
using FMMatchLens.Plugin.Persistence;
using FMMatchLens.Plugin.Persistence.Indexing;
using FMMatchLens.Plugin.Services;

namespace FMMatchLens.Plugin.Queries;

internal sealed partial class ArchiveCatalog
{
    internal static Entry Resolve(Snapshot snapshot, string id)
    {
        if (snapshot.Rows.TryGetValue(id, out var entry)) return entry;
        var matches = snapshot.Rows.Values.Where(x => x.Item.DatabaseRef == id || x.Item.LegacyRef == id).Take(2).ToArray();
        return matches.Length switch
        {
            1 => matches[0],
            0 => throw new LensReadException(ReadFailure.ArchiveNotFound),
            _ => throw new LensReadException(ReadFailure.AmbiguousArchive)
        };
    }

    private void Check(Entry entry)
    {
        var file = new FileInfo(entry.Path);
        if (file.Exists && file.Length == entry.Item.FileSizeBytes && file.LastWriteTimeUtc.Ticks == entry.Modified
            && !file.Attributes.HasFlag(FileAttributes.ReparsePoint))
        {
            var dir = file.Directory;
            while (dir != null && dir.FullName != _root && !dir.Attributes.HasFlag(FileAttributes.ReparsePoint))
                dir = dir.Parent;
            if (dir?.FullName == _root) return;
        }
        Invalidate();
        throw new LensReadException(ReadFailure.ArchiveNotFound);
    }

    private async Task<T> Read<T>(string id, Func<Entry, ArchiveDatabase?, T> read, CancellationToken ct)
    {
        var snapshot = await Get(ct).ConfigureAwait(false);
        var entry = Resolve(snapshot, id);
        await _reads.WaitAsync(ct).ConfigureAwait(false);
        try
        {
            return await Task.Run(() =>
            {
                Check(entry);
                try { return read(entry, snapshot.Database); }
                catch (Exception e) when (e is IOException or InvalidDataException or UnauthorizedAccessException)
                { throw new LensReadException(ReadFailure.Unavailable); }
            }, ct).ConfigureAwait(false);
        }
        finally { _reads.Release(); }
    }

    internal Task<FileStream> Open(string id, CancellationToken ct) => Read(id, (row, _) =>
        new FileStream(row.Path, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete, 65536, true), ct);

    public Task<ArchivePreview> Preview(string id, CancellationToken ct) => Read(id, (row, db) =>
    {
        JsonElement? data = null;
        string? name = null;
        if (row.Item.DatabaseRef is { } reference)
        {
            try { data = db?.Preview(reference); }
            catch (Microsoft.Data.Sqlite.SqliteException) { Invalidate(); }
        }
        if (data == null)
        {
            if (!ArchiveReader.TryScan(row.Path, row.Item.LastTick, null, 1, 1, true, out var scan))
                throw new LensReadException(ReadFailure.Unavailable);
            data = JsonSerializer.SerializeToElement(ArchivePreviewProjection.Create(scan));
            name = scan.Metadata?.Players.FirstOrDefault(p => (p.Uid ?? p.PlayerId) == scan.Metadata.PomUid).DisplayName;
        }
        else name = data.Value.GetProperty("n").GetString();
        static ArchiveTeamStats? Stats(JsonElement stat)
        {
            if (stat.ValueKind != JsonValueKind.Array || stat.GetArrayLength() < 13) return null;
            var x = stat.EnumerateArray().Select(n => n.GetDouble()).ToArray();
            return new(x[0], x[1], x[2], x[3], x[4], x[5], x[6], x[7], x[8], x[9], x[10], x[11], x[12]);
        }
        var p = data.Value.GetProperty("p");
        return new ArchivePreview(row.Item.Id, Stats(data.Value.GetProperty("h")), Stats(data.Value.GetProperty("a")),
            p.ValueKind == JsonValueKind.Array && p.GetArrayLength() == 3
                ? new((uint)p[0].GetDouble(), name, p[1].GetDouble() == 1 ? TeamSide.Home : TeamSide.Away, p[2].GetDouble()) : null);
    }, ct);

    // Reading one page may require replaying a file with unindexed identities. Retain at most
    // one bounded, fingerprinted event array so subsequent pages do not repeat that scan.
    private sealed record FileEvents(string Id, long Length, long Modified, Domain.NativeMomentumEventData[] Items);
    private readonly object _eventsGate = new();
    private FileEvents? _fileEvents;

    private List<Domain.NativeMomentumEventData>? FilePage(Entry row, int offset, int count, bool load, CancellationToken ct)
    {
        lock (_eventsGate)
        {
            ct.ThrowIfCancellationRequested();
            var cached = _fileEvents;
            if (cached == null || cached.Id != row.Item.Id || cached.Length != row.Item.FileSizeBytes || cached.Modified != row.Modified)
            {
                if (!load) return null;
                var items = ArchiveReader.ReadEvents(row.Path).OrderBy(x => x.SequenceIndex).Select(x => x.Event).ToArray();
                Check(row);
                ct.ThrowIfCancellationRequested();
                cached = new(row.Item.Id, row.Item.FileSizeBytes, row.Modified, items);
                if (items.Length <= 16384 && items.Sum(e => (long)e.TrajectoryPoints.Count) <= 262144)
                    _fileEvents = cached;
            }
            return cached.Items.Skip(offset).Take(count).ToList();
        }
    }

    public Task<ArchiveEvents> Events(string id, int offset, int limit, CancellationToken ct)
    {
        if (offset < 0 || limit is < 1 or > 1000) throw new ArgumentOutOfRangeException();
        return Read(id, (row, db) =>
        {
            var data = FilePage(row, offset, limit + 1, false, ct);
            if (data == null && row.Item.DatabaseRef is { } reference)
            {
                try { data = db?.EventPage(reference, row.Item.FileSizeBytes, row.Modified, offset, limit + 1); }
                catch (Microsoft.Data.Sqlite.SqliteException) { Invalidate(); }
            }
            data ??= FilePage(row, offset, limit + 1, true, ct)!;
            return new ArchiveEvents(row.Item.Id, Array.AsReadOnly(data.Take(limit).Select(e =>
                new ArchiveEvent(e.SequenceIndex, e.EventIndex, EventQueryService.Project(e))).ToArray()),
                data.Count > limit ? offset + limit : null);
        }, ct);
    }
}
