namespace FMMatchLens.Plugin.Api.V1;

internal sealed record ApiOptions(bool AllowLegacy = true, Func<long>? Clock = null,
    int PageBytes = 16 * 1024 * 1024, int ItemBytes = 4_194_304, bool WebSockets = true, bool Analysis = true, bool Catalog = true);

internal sealed class ApiFault(int status, string code) : Exception(code)
{
    public int Status { get; } = status;
    public string Code { get; } = code;
}
