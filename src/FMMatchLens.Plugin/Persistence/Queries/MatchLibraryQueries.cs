using System.Text;
using System.Text.Json;
using FMMatchLens.Plugin.Services;
using Microsoft.Data.Sqlite;
using static FMMatchLens.Plugin.Persistence.SqliteCommands;

namespace FMMatchLens.Plugin.Persistence.Queries;

internal sealed partial class MatchLibraryQueries
{
    private readonly SqliteConnectionFactory _connections;
    private SqliteConnection Open() => _connections.Open();
    private readonly string _root;
    internal MatchLibraryQueries(SqliteConnectionFactory connections) { _connections = connections; _root = connections.Options.ArchiveRoot; }
    public string? FindPath(string matchId)
    {
        if (!ArchiveReference.TryParse(matchId, out var id)) return null;
        using var db = Open();
        var relative = Scalar(db, "SELECT relative_path FROM archives WHERE archive_id=$id", ("$id", id)) as string;
        if (relative is null) return null;
        var full = Path.GetFullPath(Path.Combine(_root, relative));
        var comparison = OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal;
        return full.StartsWith(_root + Path.DirectorySeparatorChar, comparison) && File.Exists(full) ? full : null;
    }

    public JsonElement? Preview(string reference)
    {
        if (!ArchiveReference.TryParse(reference, out var id)) return null;
        using var db = Open();
        using var command = Command(db, @"SELECT a.summary_json,p.display_name FROM archives a
            LEFT JOIN players p ON p.uid=json_extract(a.summary_json,'$.p[0]') WHERE a.archive_id=$id", ("$id", id));
        using var reader = command.ExecuteReader();
        if (!reader.Read() || reader.IsDBNull(0)) return null;
        var payload = JsonSerializer.Deserialize<JsonElement>(reader.GetString(0));
        return JsonSerializer.SerializeToElement(new { h = payload.GetProperty("h"), a = payload.GetProperty("a"),
            p = payload.GetProperty("p"), n = reader.IsDBNull(1) ? null : reader.GetString(1),
            s = payload.TryGetProperty("s", out var stage) ? stage : (JsonElement?)null }, DatabaseJson.Options);
    }

    internal MatchArchiveSummary? Get(string reference)
    {
        if (!ArchiveReference.TryParse(reference, out var id)) return null;
        using var db = Open();
        using var command = Command(db, "SELECT * FROM archive_matches WHERE archive_id=$id", ("$id", id));
        using var reader = command.ExecuteReader();
        return reader.Read() ? ReadSummary(reader) : null;
    }

    private static MatchArchiveSummary ReadSummary(SqliteDataReader r)
    {
        long Number(string column) => r.GetInt64(r.GetOrdinal(column));
        string? Text(string column) => r.IsDBNull(r.GetOrdinal(column)) ? null : r.GetString(r.GetOrdinal(column));
        bool? Flag(string column) => r.IsDBNull(r.GetOrdinal(column)) ? null : Number(column) != 0;
        uint? Uid(string column) => r.IsDBNull(r.GetOrdinal(column)) ? null : checked((uint)Number(column));
        var id = Number("archive_id");
        var relative = Text("relative_path")!;
        var result = Text("player_result");
        return new MatchArchiveSummary(ArchiveReference.Format(id), Path.GetFileName(relative), Number("started_at"),
            r.IsDBNull(r.GetOrdinal("ended_at")) ? null : Number("ended_at"), Number("ended") != 0,
            (int)Number("frame_count"), (int)Number("first_tick"), (int)Number("last_tick"),
            Text("home_name"), Text("away_name"), Text("match_date"), (int)Number("home_goals"), (int)Number("away_goals"),
            Flag("home_human"), Flag("away_human"),
            Enum.TryParse<ArchivePlayerResult>(result, true, out var parsed) ? parsed : null,
            Number("file_size"), Uid("competition_uid"), Text("competition_name"), null, null, null, null)
        {
            StageName = Text("stage_name"), RoundName = Text("round_name"), LegName = Text("leg_name"),
            ArchiveId = id, RelativePath = relative, CompetitionFolder = Path.GetDirectoryName(relative)?.Replace('\\','/'),
            HomeTeamUid = Uid("home_team_uid"), AwayTeamUid = Uid("away_team_uid"),
            HomeClubUid = Uid("home_club_uid"), AwayClubUid = Uid("away_club_uid"),
            Favorite = Number("favorite") != 0,
            DuplicateGroupId = r.IsDBNull(r.GetOrdinal("duplicate_group_id")) ? null : Number("duplicate_group_id"),
            LastViewedAt = r.IsDBNull(r.GetOrdinal("last_viewed_at")) ? null : Number("last_viewed_at")
        };
    }

    internal Dictionary<string, (MatchArchiveSummary Summary, long Modified, string Search)> Catalog()
    {
        using var db = Open();
        using var command = Command(db, "SELECT * FROM archive_matches WHERE ended=1");
        using var reader = command.ExecuteReader();
        var rows = new Dictionary<string, (MatchArchiveSummary, long, string)>();
        while (reader.Read())
        {
            var summary = ReadSummary(reader);
            rows[summary.RelativePath!] = (summary, (long)reader["modified_ticks"], reader["search_text"].ToString()!);
        }
        return rows;
    }

    public LibraryPage Query(LibraryQuery query)
    {
        using var db = Open();
        using var transaction = db.BeginTransaction(deferred: true);
        var args = new List<(string, object?)>();
        var scope = "1=1";
        if (query.Season != "all") { scope += " AND a.season=$season"; args.Add(("$season", query.Season)); }
        scope += query.Scope switch { "mine" => " AND a.is_mine=1", "favorites" => " AND a.favorite=1",
            "recent" => " AND a.last_viewed_at IS NOT NULL", _ => "" };
        // Preserve the existing frontend's distinct scope/facet and search counts.
        const string from = " FROM archive_matches a ";
        int Count(string where) => Convert.ToInt32(Scalar(db, "SELECT COUNT(*)" + from + "WHERE " + where, args.ToArray()));
        var total = Count("1=1");
        var storage = Convert.ToInt64(Scalar(db, "SELECT COALESCE(SUM(file_size),0) FROM archives"));
        var scopeCount = Count(scope);
        var competitions = new List<LibraryCompetition>();
        using (var command = Command(db, "SELECT COALESCE(a.competition_uid,0),COALESCE(MAX(a.competition_name),'—'),COUNT(*)" + from + "WHERE " + scope + " GROUP BY COALESCE(a.competition_uid,0) ORDER BY 2", args.ToArray()))
        using (var reader = command.ExecuteReader())
            while (reader.Read()) competitions.Add(new LibraryCompetition(checked((uint)reader.GetInt64(0)), reader.GetString(1), reader.GetInt32(2), null));
        var seasons = new List<string>();
        using (var command = Command(db, "SELECT DISTINCT season FROM archives ORDER BY season DESC"))
        using (var reader = command.ExecuteReader()) while (reader.Read()) seasons.Add(reader.GetString(0));
        var where = scope;
        if (query.CompetitionUid.HasValue) { where += " AND COALESCE(a.competition_uid,0)=$comp"; args.Add(("$comp", query.CompetitionUid.Value)); }
        if (query.From.Length > 0) { where += " AND a.match_date >= $from"; args.Add(("$from", query.From)); }
        if (query.To.Length > 0) { where += " AND a.match_date <= $to"; args.Add(("$to", query.To)); }
        foreach (var term in DatabaseSearchText.Normalize(query.Search).Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries))
        {
            var key = "$term" + args.Count;
            if (term.EnumerateRunes().Count() >= 3 && !term.Contains('%') && !term.Contains('_'))
            {
                where += $" AND a.archive_id IN (SELECT rowid FROM archive_search WHERE search_text LIKE {key})";
                args.Add((key, "%" + term + "%"));
            }
            else
            {
                where += $" AND instr(a.search_text,{key})>0";
                args.Add((key, term));
            }
        }
        var count = Count(where);
        var pageSize = Math.Clamp(query.PageSize, 1, 200);
        var pageCount = Math.Max(1, (int)Math.Ceiling(count / (double)pageSize));
        var page = Math.Clamp(query.Page, 0, pageCount - 1);
        var sort = query.Sort switch { "goals" => "a.total_goals", "homeName" => "a.home_name",
            "awayName" => "a.away_name", "competitionName" => "a.competition_name", "fileSizeBytes" => "a.file_size",
            "startedAt" => "a.started_at", _ => "a.match_date" };
        args.Add(("$limit", pageSize)); args.Add(("$offset", (long)page * pageSize));
        var items = new List<MatchArchiveSummary>();
        using (var command = Command(db, "SELECT a.*" + from + "WHERE " + where +
            $" ORDER BY {sort} {(query.Desc ? "DESC" : "ASC")},a.archive_id LIMIT $limit OFFSET $offset", args.ToArray()))
        using (var reader = command.ExecuteReader())
            while (reader.Read()) items.Add(ReadSummary(reader));
        transaction.Commit();
        return new LibraryPage(items, page, pageCount, count, total, scopeCount, storage, competitions, seasons, Array.Empty<string>());
    }
}
