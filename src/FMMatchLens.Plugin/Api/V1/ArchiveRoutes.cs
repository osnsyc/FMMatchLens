using System.Globalization;
using System.Net;
using FMMatchLens.Contracts;
using FMMatchLens.Plugin.Services;

namespace FMMatchLens.Plugin.Api.V1;

internal sealed partial class ApiServer
{
    private async Task Asset(HttpListenerContext c, string[] route, CancellationToken ct)
    {
        Only(c);
        if ((route[1], route[3]) is not (("club" or "comp", "logo") or ("person", "portrait"))
            || !uint.TryParse(route[2], NumberStyles.None, CultureInfo.InvariantCulture, out var uid) || uid == 0)
            throw new ApiFault(404, "asset_not_found");
        var path = await _graphics.ResolveAsync(route[1], uid, route[3], ct);
        if (path == null || !File.Exists(path)) throw new ApiFault(404, "asset_not_found");
        var file = new FileInfo(path);
        if (!Cached(c, $"{path}:{file.Length}:{file.LastWriteTimeUtc.Ticks}"))
            await LocalApiServer.WriteAssetAsync(c.Response, path, ct);
    }

    private async Task Archives(HttpListenerContext c, string[] route, CancellationToken ct)
    {
        var catalog = _catalog ?? throw new ApiFault(404, "not_found");
        var q = c.Request.QueryString;
        if (route.Length == 1)
        {
            Only(c, "page", "pageSize", "scope", "competitionUid", "from", "to", "search", "season", "sort", "desc", "include", "localIds");
            var include = ListOf(q["include"], 2) ?? Array.Empty<string>();
            if (include.Any(i => i is not ("facets" or "counts"))) throw new ApiFault(400, "invalid_include");
            if (q["from"] != null && q["to"] != null && string.CompareOrdinal(q["from"], q["to"]) > 0)
                throw new ApiFault(400, "invalid_date_range");
            foreach (var key in new[] { "from", "to" })
                if (q[key] is string date && !DateTime.TryParseExact(date, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _))
                    throw new ApiFault(400, "invalid_date");
            var query = new ArchiveFilter(q["season"] ?? "all", q["scope"] ?? "all",
                q["competitionUid"] is string uid ? uint.Parse(uid, NumberStyles.None, CultureInfo.InvariantCulture) : null,
                q["search"] ?? "", q["from"] ?? "", q["to"] ?? "", q["sort"] ?? "matchDate",
                q["desc"] switch { null or "true" => true, "false" => false, _ => throw new ApiFault(400, "invalid_desc") },
                Number(q, "page", 0, 0, int.MaxValue), Number(q, "pageSize", 50, 1, 200));
            var snapshot = await catalog.Get(ct);
            var page = await catalog.List(query, ct, ListOf(q["localIds"], 256)?.ToHashSet(), snapshot);
            if (Cached(c, $"{snapshot.Preferences}:{page.Revision}:{c.Request.RawUrl}")) return;
            await Send(c, new
            {
                page.Revision, page.Indexed, preferenceRevision = snapshot.Preferences, page.Items, page.Page, page.PageSize, page.PageCount, page.TotalCount,
                counts = include.Contains("counts") ? new { page.TotalLibrary, page.ScopeCount, page.StorageBytes } : null,
                facets = include.Contains("facets") ? new { page.Competitions, page.Seasons } : null
            }, ct);
            return;
        }
        if (route[2] == "events")
        {
            Only(c, "limit", "offset");
            await Send(c, await catalog.Events(route[1], Number(q, "offset", 0, 0, int.MaxValue),
                Number(q, "limit", 200, 1, 1000), ct), ct);
            return;
        }
        Only(c);
        if (route[2] == "preview")
        {
            var preview = await catalog.Preview(route[1], ct);
            if (!Cached(c, $"{catalog.Revision}:{preview.Id}:preview")) await Send(c, preview, ct);
            return;
        }
        await using var stream = await catalog.Open(route[1], ct);
        c.Response.ContentType = "application/octet-stream";
        c.Response.Headers["X-Archive-File-Name"] = Uri.EscapeDataString(Path.GetFileName(stream.Name));
        c.Response.ContentLength64 = stream.Length;
        await LocalApiServer.CopyArchiveBytesAsync(stream, c.Response.OutputStream, stream.Length, ct);
        c.Response.Close();
    }
}
