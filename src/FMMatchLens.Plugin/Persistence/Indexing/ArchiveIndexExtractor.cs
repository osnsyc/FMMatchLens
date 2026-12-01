using System.Globalization;
using System.Text.Json;
using FMMatchLens.Plugin.Services;
using FMMatchLens.Plugin.Domain;

namespace FMMatchLens.Plugin.Persistence.Indexing;

internal sealed class ArchiveIndexExtractor
{
    internal ArchiveIndexData Extract(string path, string relative)
    {
        if (!ArchiveReader.TryScan(path, 0, null, 1, 0, false, out var scan))
            throw new InvalidDataException("Unable to read archive summary.");
        var summary = scan.Summary with { RelativePath = relative,
            CompetitionFolder = Path.GetDirectoryName(relative)?.Replace('\\', '/') };
        var preview = JsonSerializer.Serialize(ArchivePreviewProjection.Create(scan), DatabaseJson.Options);
        if (summary.LastTick >= 0 && ArchiveReader.TryScan(path, summary.LastTick, null, 1, 1, true, out var last))
            preview = JsonSerializer.Serialize(ArchivePreviewProjection.Create(last), DatabaseJson.Options);
        var date = summary.MatchDate?.Length >= 10 ? summary.MatchDate[..10] : null;
        var season = "—";
        if (DateTime.TryParseExact(date, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var parsed))
        {
            var year = parsed.Month >= 7 ? parsed.Year : parsed.Year - 1;
            season = $"{year}/{(year + 1) % 100:00}";
        }
        return new ArchiveIndexData(summary, preview, date, season, scan.Metadata,
            scan.MetadataTimeline.SelectMany(m => m.Players)
                .Concat(scan.Metadata?.Players ?? Array.Empty<RealtimePlayerMetadata>())
                .Where(p => p.Uid is > 0)
                .GroupBy(p => (p.Team, p.Uid)).Select(g => g.Last()).ToArray());
    }
}

internal sealed record ArchiveIndexData(MatchArchiveSummary Summary, string? Preview, string? Date, string Season,
    RealtimeMatchMetadata? Metadata, IReadOnlyList<RealtimePlayerMetadata> Players);
