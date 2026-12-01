using System.Text.Json;
using System.Text.Json.Serialization;
namespace FMMatchLens.Plugin.Persistence;
internal static class DatabaseJson
{
    internal static readonly JsonSerializerOptions Options = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true,
        Converters = { new JsonStringEnumConverter(JsonNamingPolicy.CamelCase) }
    };
}
