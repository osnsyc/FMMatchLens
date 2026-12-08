namespace FMMatchLens.Plugin.Persistence.Indexing;

internal static class ArchiveIndexVersions
{
    // Summary/preview/entities and momentum events have independent extraction versions.
    internal const int Summary = 3;
    internal const int MomentumEvents = 1;
}
