namespace FMMatchLens.Plugin.Memory;

internal sealed class GameMatchTickSignature
{
    // FM 27.2.0 Steam: entry RVA 0x04802ED0, unique executable/unwind entry.
    // Keep GAME_MATCH field displacements exact; wildcard relative addresses.
    private const string SteamPattern =
        "41 57 41 56 41 55 41 54 56 57 55 53 48 83 EC 58 " +
        "48 8B 05 ? ? ? ? 48 31 E0 48 89 44 24 50 " +
        "0F AE 5C 24 4C B8 FF 9F FF FF 23 44 24 4C " +
        "89 44 24 48 0F AE 54 24 48 0F AE 5C 24 44 " +
        "B8 00 80 00 00 0B 44 24 44 89 44 24 40 0F AE 54 24 40 " +
        "80 B9 80 55 01 00 01 0F 85 ? ? ? ? 48 89 CF " +
        "80 B9 7E 55 01 00 01 0F 85 ? ? ? ? " +
        "80 BF 85 55 01 00 00 0F 84 ? ? ? ?";

    // XGP: retain its R8D spill and zero/nonzero branches, updating the three
    // state displacements for the 27.2.0 layout.
    private const string XgpPattern =
        "41 57 41 56 41 55 41 54 56 57 55 53 48 83 EC 58 " +
        "44 89 44 24 3C 48 8B 05 ? ? ? ? 48 31 E0 48 89 44 24 50 " +
        "0F AE 5C 24 4C B8 FF 9F FF FF 23 44 24 4C " +
        "89 44 24 48 0F AE 54 24 48 0F AE 5C 24 44 " +
        "B8 00 80 00 00 0B 44 24 44 89 44 24 40 0F AE 54 24 40 " +
        "80 B9 80 55 01 00 00 0F 84 ? ? ? ? 48 89 CF " +
        "80 B9 7E 55 01 00 00 0F 84 ? ? ? ? " +
        "80 BF 85 55 01 00 00 0F 84 ? ? ? ?";

    // Priority order: stop after the first signature with a match. Each signature
    // must still be unique across all executable sections before it is accepted.
    internal static IReadOnlyList<GameMatchTickSignature> All { get; } =
        Array.AsReadOnly(new[]
        {
            new GameMatchTickSignature("Steam", SteamPattern),
            new GameMatchTickSignature("XGP", XgpPattern),
        });

    // macOS on Apple Silicon (arm64 game_plugin); scanned instead of the list above
    // there, by MacHookResolver. See MacHookResolver for the instructions it matches.
    internal static GameMatchTickSignature MacArm64 { get; } =
        new("macOS arm64", MacHookResolver.MatchTickPatternArm64);

    private readonly byte?[] Bytes;

    private GameMatchTickSignature(string name, string pattern)
    {
        Name = name;
        Bytes = pattern.Split(' ')
            .Select(token => token == "?" ? (byte?)null : Convert.ToByte(token, 16)).ToArray();
    }

    internal string Name { get; }
    internal int Length => Bytes.Length;

    // Return false on ambiguity, even if one of the matches is not an entry.
    // The caller retains the candidate across chunks and executable sections.
    internal bool Scan(ReadOnlySpan<byte> data, int baseRva, ref int matchRva)
    {
        for (var offset = 0; offset <= data.Length - Bytes.Length; offset++)
        {
            var next = data.Slice(offset, data.Length - Bytes.Length - offset + 1)
                .IndexOf(Bytes[0]!.Value);
            if (next < 0) break;
            offset += next;
            var index = 1;
            for (; index < Bytes.Length; index++)
                if (Bytes[index] is { } expected && data[offset + index] != expected)
                    break;
            if (index != Bytes.Length) continue;
            var rva = checked(baseRva + offset);
            if (matchRva >= 0 && matchRva != rva) return false;
            matchRva = rva;
        }
        return true;
    }
}
