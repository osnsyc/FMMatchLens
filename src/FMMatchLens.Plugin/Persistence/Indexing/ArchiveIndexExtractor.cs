using System.Globalization;
using System.Text.Json;
using FMMatchLens.Plugin.Services;
using FMMatchLens.Plugin.Domain;

namespace FMMatchLens.Plugin.Persistence.Indexing;

internal sealed class ArchiveIndexExtractor
{
    internal ArchiveIndexData Extract(string path, string relative)
        => Extract(path, relative, false, out _);

    internal ArchiveIndexData Extract(string path, string relative, bool includeEvents,
        out IReadOnlyList<LogicalMomentumEvent>? events)
    {
        var accumulator = includeEvents ? new MomentumEventAccumulator() : null;
        if (!ArchiveReader.TryScan(path, 0, null, 1, includeEvents ? int.MaxValue : 0, includeEvents, out var scan,
                strict: includeEvents, events: accumulator))
            throw new InvalidDataException("Unable to read archive summary.");
        events = scan.Summary.Ended ? accumulator?.Snapshot() : null;
        var summary = scan.Summary with { RelativePath = relative,
            CompetitionFolder = Path.GetDirectoryName(relative)?.Replace('\\', '/') };
        var preview = JsonSerializer.Serialize(ArchivePreviewProjection.Create(scan), DatabaseJson.Options);
        var pitchFrame = scan.Frames.LastOrDefault();
        if (!includeEvents && summary.LastTick >= 0 && ArchiveReader.TryScan(path, summary.LastTick, null, 1, 1, true, out var last))
        {
            preview = JsonSerializer.Serialize(ArchivePreviewProjection.Create(last), DatabaseJson.Options);
            pitchFrame = last.Frames.LastOrDefault();
        }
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
                .GroupBy(p => (p.Team, p.Uid)).Select(g => g.Last()).ToArray(),
            ValidPitch(scan.Metadata?.HalfPitchWidth) ?? ValidPitch(pitchFrame?.HalfPitchWidth),
            ValidPitch(scan.Metadata?.HalfPitchLength) ?? ValidPitch(pitchFrame?.HalfPitchLength));
    }

    internal static float? ValidPitch(float? value)
        => value is > 0 and <= 1_000 && float.IsFinite(value.Value) ? value : null;
}

internal sealed record ArchiveIndexData(MatchArchiveSummary Summary, string? Preview, string? Date, string Season,
    RealtimeMatchMetadata? Metadata, IReadOnlyList<RealtimePlayerMetadata> Players,
    float? HalfPitchWidth, float? HalfPitchLength);
