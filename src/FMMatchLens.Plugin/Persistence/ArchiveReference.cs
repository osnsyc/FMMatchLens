using System.Globalization;

namespace FMMatchLens.Plugin.Persistence;

/// <summary>Transport reference for a local database row, independent of the capture ID in .fmlens.</summary>
internal static class ArchiveReference
{
    internal static string Format(long id) => "archive-" + id.ToString(CultureInfo.InvariantCulture);
    internal static bool TryParse(string reference, out long id)
    {
        id = 0;
        var value = reference.StartsWith("archive-", StringComparison.Ordinal) ? reference.AsSpan(8) : reference.AsSpan();
        return long.TryParse(value, NumberStyles.None, CultureInfo.InvariantCulture, out id) && id > 0;
    }
}
