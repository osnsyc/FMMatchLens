namespace FMMatchLens.Plugin.Api.V1;

internal sealed record ApiOptions(bool AllowLegacy = true, Func<long>? Clock = null);

internal sealed class ApiFault(int status, string code) : Exception(code)
{
    public int Status { get; } = status;
    public string Code { get; } = code;
}
