using System.Globalization;

namespace FMMatchLens.Plugin.Memory;

internal static class GameMatchDateDecoder
{
    public static uint? DateCode(ulong raw) => IsValid(raw)
        ? (uint)(((raw >> 17) & 0x7FFF) << 16 | ((raw >> 8) & 0x1FF)) : null;

    public static uint? ScheduleDateCode(uint raw)
    {
        var year = (int)(raw >> 16);
        var day = (int)(raw & 0x1FF);
        return year is >= 1900 and <= 2100 && day >= 1 && day <= (DateTime.IsLeapYear(year) ? 366 : 365)
            ? raw & 0xFFFF01FFu : null; // Ignore schedule kickoff-time bits.
    }
    public static bool IsValid(ulong raw)
    {
        var year = (int)((raw >> 17) & 0x7FFF);
        var day = (int)((raw >> 8) & 0x1FF);
        return year is >= 1900 and <= 2100 && day >= 1 && day <= (DateTime.IsLeapYear(year) ? 366 : 365);
    }

    public static string? Decode(ulong raw)
    {
        var year = (int)((raw >> 17) & 0x7FFF);
        var day = (int)((raw >> 8) & 0x1FF);
        return IsValid(raw)
            ? new DateTime(year, 1, 1).AddDays(day - 1).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)
            : null;
    }
}
