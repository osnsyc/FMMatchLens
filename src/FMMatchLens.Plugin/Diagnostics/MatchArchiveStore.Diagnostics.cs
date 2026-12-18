using System.Text.Json;
using FMMatchLens.Plugin.Diagnostics;

namespace FMMatchLens.Plugin.Services;

internal sealed partial class MatchArchiveStore
{
    private void WriteCaptureStatus(string path, bool complete, bool ended, int first, int last, long missing,
        uint? competitionUid, string? competitionName, double? finalizeMs = null,
        ArchivePerformanceSnapshot? archivePerformance = null)
    {
        if (!PluginLogger.IsDebugEnabled) return;

        File.WriteAllText(path + ".capture.json", JsonSerializer.Serialize(new
        {
            SchemaVersion = 2, Complete = complete, ContainerCompleted = ended,
            FirstTick = first, LastTick = last, MissingTicks = missing,
            CompetitionUid = competitionUid, CompetitionName = competitionName,
            CompetitionFolder = Path.GetFileName(Path.GetDirectoryName(path)),
            ArchivePerformance = archivePerformance ?? LastArchivePerformance, ArchiveFinalizeMs = finalizeMs,
            ArchiveCompletedAtUtc = DateTimeOffset.UtcNow
        }));
    }

    internal void SaveLiveTimelinePerformance(string archivePath, object performance)
    {
        if (!PluginLogger.IsDebugEnabled || !_retainArchiveNotice) return;
        var path = archivePath + ".capture.json";
        try
        {
            var json = System.Text.Json.Nodes.JsonNode.Parse(File.ReadAllText(path))!;
            json["TimelinePerformance"] = JsonSerializer.SerializeToNode(performance);
            File.WriteAllText(path, json.ToJsonString());
        }
        catch (Exception ex) { ArchiveDiagnostics.Warning($"Unable to save timeline performance: {path}: {ex.Message}"); }
    }
}
