using System.Text;

namespace FMMatchLens.Plugin.Persistence;

internal static class DatabaseSearchText
{
    internal static string Normalize(string value) => value.Normalize(NormalizationForm.FormKC).ToLowerInvariant();
}
