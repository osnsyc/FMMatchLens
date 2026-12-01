namespace FMMatchLens.Plugin.Persistence.Indexing;

internal static class ArchiveIndexVersions
{
    // Summary, compact preview and entity references currently share one extraction
    // version. Independent versions can be added with future statistics/event indexes.
    internal const int Summary = 3;
}
