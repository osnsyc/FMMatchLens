using System.Globalization;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using FMMatchLens.Plugin.Persistence.Queries;
using FMMatchLens.Plugin.Queries;

namespace FMMatchLens.Plugin.Api.V1;

internal sealed partial class ApiServer
{
    private readonly SemaphoreSlim _write = new(1);
    private readonly Dictionary<string, (string Fingerprint, string Revision)> _retries = new();
    private readonly Queue<string> _retryOrder = new();
    private readonly object _fileScans = new();
    private long _requested, _completed, _failed;

    private async Task Library(HttpListenerContext c, string action, CancellationToken ct)
    {
        var catalog = _catalog ?? throw new ApiFault(404, "not_found");
        Only(c);
        var db = catalog.Database;
        if (action == "status")
        {
            var progress = db?.Index.Progress;
            long requested, completed, failed;
            lock (_fileScans) (requested, completed, failed) = (_requested, _completed, _failed);
            var starting = db == null && JsonSerializer.SerializeToElement(catalog.DatabaseStatus)
                .TryGetProperty("initializing", out var value) && value.GetBoolean();
            await Send(c, new
            {
                indexed = db != null, initializing = starting, ready = progress?.Ready ?? !starting,
                indexing = progress?.Indexing ?? requested > Math.Max(completed, failed),
                requestedScanId = progress?.Requested ?? requested, completedScanId = progress?.Completed ?? completed,
                failedScanId = progress?.Failed ?? failed, error = progress?.Error ?? failed > completed,
                catalogRevision = catalog.Revision, indexRevision = db?.Index.Revision ?? 0,
                preferenceRevision = db?.PreferenceRevision
            }, ct);
            return;
        }
        if (action == "refresh")
        {
            if (c.Request.HasEntityBody) throw new ApiFault(400, "unexpected_body");
            long scanId;
            try { scanId = db?.RequestScan() ?? RefreshFiles(catalog); }
            catch (InvalidOperationException) { throw new ApiFault(503, "queue_full"); }
            c.Response.StatusCode = 202;
            await Send(c, new { scanId, indexed = db != null }, ct);
            return;
        }

        var body = await Body(c, 65536, ct);
        var key = c.Request.Headers["Idempotency-Key"];
        if (key is { Length: > 128 or 0 }) throw new ApiFault(400, "invalid_key");
        var expected = c.Request.Headers["If-Match"];
        if (expected == null) throw new ApiFault(428, "precondition_required");
        var fingerprint = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(expected + body.GetRawText())));
        string revision;
        await _write.WaitAsync(ct);
        try
        {
            var slot = key!;
            if (key != null && _retries.TryGetValue(slot, out var cached))
            {
                if (cached.Fingerprint != fingerprint) throw new ApiFault(409, "idempotency_conflict");
                revision = cached.Revision;
            }
            else
            {
                var snapshot = await catalog.Get(ct);
                if (db == null || db != snapshot.Database) throw new ApiFault(503, "preferences_unavailable");
                if (expected != Quote(snapshot.Preferences!)) throw new ApiFault(412, "preference_conflict");
                var changes = ParseChanges(body, snapshot);
                ct.ThrowIfCancellationRequested();
                try
                {
                    revision = db.TrySavePreferences(changes, snapshot.Preferences)
                        ?? throw new ApiFault(412, "preference_conflict");
                }
                catch (Microsoft.Data.Sqlite.SqliteException) { throw new ApiFault(503, "write_unavailable"); }
                await catalog.ApplyPreferences(snapshot, changes, revision);
                if (key != null)
                {
                    if (_retries.Count == 512) _retries.Remove(_retryOrder.Dequeue());
                    _retries.Add(slot, (fingerprint, revision));
                    _retryOrder.Enqueue(slot);
                }
            }
        }
        finally { _write.Release(); }
        c.Response.Headers["ETag"] = Quote(revision);
        await Send(c, new { preferenceRevision = revision }, ct);
    }

    private static string Quote(string revision) => "\"" + revision + "\"";

    private static LibraryPreferences ParseChanges(JsonElement body, ArchiveCatalog.Snapshot snapshot)
    {
        if (body.EnumerateObject().Count() != 1 || !body.TryGetProperty("changes", out var entries)
            || entries.ValueKind != JsonValueKind.Array || entries.GetArrayLength() is < 1 or > 256)
            throw new ApiFault(400, "invalid_changes");
        var favorites = new Dictionary<string, bool>();
        var viewed = new Dictionary<string, long>();
        foreach (var item in entries.EnumerateArray())
        {
            if (item.ValueKind != JsonValueKind.Object || !item.TryGetProperty("id", out var id)
                || id.ValueKind != JsonValueKind.String || item.EnumerateObject().Any(x => x.Name is not ("id" or "favorite" or "viewed"))
                || !(item.TryGetProperty("favorite", out _) || item.TryGetProperty("viewed", out _)))
                throw new ApiFault(400, "invalid_change");
            var reference = ArchiveCatalog.Resolve(snapshot, id.GetString()!).Item.DatabaseRef
                ?? throw new ApiFault(409, "index_pending");
            if (item.TryGetProperty("favorite", out var favorite))
            {
                if (favorite.ValueKind is not (JsonValueKind.True or JsonValueKind.False)) throw new ApiFault(400, "invalid_favorite");
                favorites[reference] = favorite.GetBoolean();
            }
            if (item.TryGetProperty("viewed", out var timestamp))
            {
                if (timestamp.ValueKind != JsonValueKind.String || !long.TryParse(timestamp.GetString(), NumberStyles.None,
                    CultureInfo.InvariantCulture, out var ms) || ms is < 1 or > 253402300799999)
                    throw new ApiFault(400, "invalid_viewed");
                viewed[reference] = Math.Max(viewed.GetValueOrDefault(reference), ms);
            }
        }
        return new(favorites, viewed);
    }

    private long RefreshFiles(ArchiveCatalog catalog)
    {
        lock (_fileScans)
        {
            if (_requested > Math.Max(_completed, _failed)) return _requested;
            var id = ++_requested;
            _ = Task.Run(async () =>
            {
                try
                {
                    catalog.Invalidate();
                    await catalog.Get(default);
                    lock (_fileScans) _completed = id;
                }
                catch { lock (_fileScans) _failed = id; }
            });
            return id;
        }
    }
}
