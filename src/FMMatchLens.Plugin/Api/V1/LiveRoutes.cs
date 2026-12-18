using System.Collections.Specialized;
using System.Globalization;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using FMMatchLens.Contracts;
using FMMatchLens.Plugin.Queries;

namespace FMMatchLens.Plugin.Api.V1;

internal sealed partial class ApiServer
{
    private readonly MatchQueryService _queries;
    private readonly Handles<ReadView> _views = new(1024, 30_000);
    private readonly Handles<PageCursor> _cursors = new(8192, 30 * 60_000);
    private readonly Handles<byte[]> _parts = new(64, 30_000);
    private readonly SemaphoreSlim _pages = new(4, 4);

    private static int Number(NameValueCollection q, string key, int fallback, int min, int max) =>
        q[key] == null ? fallback : int.TryParse(q[key], NumberStyles.None, CultureInfo.InvariantCulture, out int n)
        && n >= min && n <= max ? n : throw new ApiFault(400, "invalid_" + key);

    private static string[]? ListOf(string? input, int max)
    {
        if (input == null) return null;
        var items = input.Split(',');
        if (items.Length > max || items.Any(string.IsNullOrEmpty)) throw new ApiFault(400, "invalid_filter");
        return items;
    }

    private static PlayerSelection Selection(NameValueCollection q) => new()
    {
        Team = q["team"] switch
        {
            null => null, "home" => TeamSide.Home, "away" => TeamSide.Away,
            _ => throw new ApiFault(400, "invalid_team")
        },
        PlayerUids = ListOf(q["participantIds"], 128)?.Select(s =>
            uint.Parse(s, NumberStyles.None, CultureInfo.InvariantCulture)).ToArray()
    };

    private static bool Cached(HttpListenerContext c, string version)
    {
        var etag = "W/\"" + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(version))) + "\"";
        c.Response.Headers["ETag"] = etag;
        c.Response.Headers["Cache-Control"] = "private, no-cache";
        if (c.Request.Headers["If-None-Match"]?.Split(',').Any(s => s.Trim() is "*" || s.Trim() == etag) != true) return false;
        Empty(c, 304);
        return true;
    }

    private string? Freeze(ref MatchView view)
    {
        string? readToken = null;
        if (view.Status is { SessionId: not null, Availability: LensAvailability.Ready })
        {
            var token = _queries.OpenView();
            view = _queries.Resolve(token).View;
            readToken = _views.Add(token.Through.SessionId!, Now, token);
        }
        return readToken;
    }

    private static object Pointer(MatchView view, string? readToken)
    {
        var s = view.Status;
        return new
        {
            apiVersion = "v1", s.Availability, s.State, s.SessionId, s.MatchId, s.Revision, readToken,
            head = new { s.FrameRevision, s.MetadataRevision, s.TacticsRevision, s.EventSequence, s.FrameCount,
                s.MissingTicks, s.PomSettled }, summary = view.Summary
        };
    }

    private async Task Live(HttpListenerContext c, string[] route, CancellationToken ct)
    {
        var q = c.Request.QueryString;
        var current = _queries.Current;
        if (route.Length == 1)
        {
            Only(c);
            // Freeze once before constructing either the validator or response.
            // Capture can advance while the read lease is being acquired.
            var readToken = Freeze(ref current);
            var s = current.Status;
            if (!Cached(c, $"{s.Availability}:{s.SessionId}:{s.Revision}"))
                await Send(c, Pointer(current, readToken), ct);
            return;
        }
        var sid = route[1];
        if (current.Status.Availability != LensAvailability.Ready) throw new ApiFault(503, "unavailable");
        if (sid != current.Status.SessionId) throw new ApiFault(409, "session_changed");
        if (route[2] == "history")
        {
            Only(c, "at", "profile", "fromTick", "toTick", "stride");
            var token = q["at"] is string key ? _views.Get(sid, Now, key) : _queries.OpenView();
            if (token.Through.SessionId != sid) throw new ApiFault(409, "session_changed");
            if (!_pages.Wait(0)) throw new ApiFault(503, "busy");
            try { await BinaryHistory(c, _queries.Resolve(token), q, ct); }
            finally { _pages.Release(); }
            return;
        }
        if (route[2] == "parts")
        {
            Only(c);
            var bytes = _parts.Get(sid, Now, route[3]);
            c.Response.ContentType = "application/octet-stream";
            c.Response.ContentLength64 = bytes.Length;
            await c.Response.OutputStream.WriteAsync(bytes, ct);
            c.Response.Close();
            return;
        }
        var page = route[2] is "frames" or "events";
        if (!page) Only(c, "at", "include", "team", "participantIds");
        else if (route[2] == "frames") Only(c, "at", "cursor", "after", "profile", "limit", "team",
            "participantIds", "fromTick", "toTick", "stride");
        else Only(c, "at", "cursor", "after", "limit", "eventTypes", "team", "participantIds");
        var cursorKey = q["cursor"] ?? q["after"];
        PageCursor? cursor = cursorKey == null ? null : _cursors.Get(sid, Now, cursorKey);
        if (cursor != null && (cursor.Resume != (q["after"] != null) || q["cursor"] != null && q["after"] != null))
            throw new ApiFault(400, "invalid_cursor");
        var viewToken = q["at"] is string at ? _views.Get(sid, Now, at)
            : cursor is { Resume: false } ? cursor.View : _queries.OpenView();
        if (viewToken.Through.SessionId != sid) throw new ApiFault(409, "session_changed");
        var lease = _queries.Resolve(viewToken);
        var players = Selection(q);
        var filter = new FrozenSelection(players);
        if (!page)
        {
            var status = lease.View.Status;
            var revision = route[2] == "metadata" ? status.MetadataRevision : status.Revision;
            var payload = route[2] == "metadata" ? Metadata(lease.View, filter, q["include"]) :
                Snapshot(lease.View, filter, q["include"]);
            if (!Cached(c, $"{sid}:{route[2]}:{revision}:{filter.Key}:{q["include"]}"))
                await Send(c, payload, ct);
            return;
        }
        if (!_pages.Wait(0)) throw new ApiFault(503, "busy");
        try
        {
            if (route[2] == "frames")
            {
                _queries.Resolve(viewToken);
                await Frames(c, lease, q, filter, cursor, ct);
            }
            else
            {
                var result = Events(lease, q, route.Length == 4, players, cursor, ct);
                _queries.Resolve(viewToken);
                await Send(c, result, ct);
            }
        }
        finally { _pages.Release(); }
    }

    private static object Snapshot(MatchView view, FrozenSelection players, string? include)
    {
        var names = ListOf(include ?? "summary", 7)!;
        var modules = LensCapabilities.None;
        foreach (var name in names) modules |= name switch
        {
            "summary" => LensCapabilities.Summary, "motion" => LensCapabilities.Motion,
            "statistics" => LensCapabilities.Statistics, "ratings" or "rating" => LensCapabilities.Ratings,
            "tactics" => LensCapabilities.Tactics, "momentum" => LensCapabilities.Momentum,
            "metadata" => LensCapabilities.Metadata, _ => throw new ApiFault(400, "invalid_module")
        };
        var data = view.Project(modules, players);
        var result = new Dictionary<string, object?> { ["through"] = data.Status };
        foreach (var name in names) result[name] = name switch
        {
            "summary" => data.Summary, "motion" => data.Motion, "statistics" => data.Statistics,
            "tactics" => data.Tactics, "ratings" or "rating" => data.Ratings, "metadata" => data.Metadata,
            _ => data.Momentum
        };
        return result;
    }

    // Preserve the dashboard's established field names while replacing all local paths with resource keys.
    internal static string? Asset(string entity, uint? uid, string? path) => uid is > 0 && !string.IsNullOrEmpty(path)
        ? $"/api/v1/assets/{entity}/{uid}/" + (entity == "person" ? "portrait" : "logo") : null;

    private static object Metadata(MatchView view, FrozenSelection selection, string? include)
    {
        var fields = ListOf(include ?? "teams,roster,venue", 8)!;
        if (fields.Except(new[] { "teams", "roster", "venue", "competition", "kits", "profiles", "attributes", "seasonStats" }).Any())
            throw new ApiFault(400, "invalid_module");
        var m = view.Head.Metadata;
        if (m == null) return new { through = view.Status, metadata = (object?)null };
        bool Has(string key) => fields.Contains(key);
        var safe = m with
        {
            Home = m.Home with { LogoPath = Asset("club", m.Home.ClubUid, m.Home.LogoPath) },
            Away = m.Away with { LogoPath = Asset("club", m.Away.ClubUid, m.Away.LogoPath) },
            Competition = Has("competition") && m.Competition is { } comp
                ? comp with { LogoPath = Asset("comp", comp.Uid, comp.LogoPath) } : null,
            Players = m.Players.Where(p => selection.Matches((TeamSide)p.Team, p.PlayerId)).Select(p => p with
            {
                PortraitPath = Asset("person", p.Uid, p.PortraitPath),
                Attributes = Has("attributes") ? p.Attributes : null,
                AttributeRanges = Has("attributes") ? p.AttributeRanges : null,
                TransferValueText = Has("attributes") ? p.TransferValueText : null,
                WeeklyWageText = Has("attributes") ? p.WeeklyWageText : null,
                Profile = Has("profiles") || Has("seasonStats") ? p.Profile == null || Has("seasonStats")
                    ? p.Profile : p.Profile with { SeasonStats = null } : null
            }).ToArray()
        };
        var data = JsonSerializer.SerializeToNode(safe, Json)!.AsObject();
        if (!Has("venue")) { data.Remove("halfPitchWidth"); data.Remove("halfPitchLength"); }
        if (!Has("competition")) data.Remove("competition");
        if (!Has("roster") && !Has("profiles") && !Has("seasonStats") && !Has("attributes")) data.Remove("players");
        foreach (var side in new[] { "home", "away" })
        {
            if (!Has("teams") && !Has("kits")) data.Remove(side);
            else if (!Has("kits"))
            {
                var team = data[side]!.AsObject();
                foreach (var key in team.Select(x => x.Key).Where(k => k.Contains("shirt", StringComparison.OrdinalIgnoreCase)).ToArray())
                    team.Remove(key);
            }
        }
        return new { through = view.Status, metadata = data };
    }
}
