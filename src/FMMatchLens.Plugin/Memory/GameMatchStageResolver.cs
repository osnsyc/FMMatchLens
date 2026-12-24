using System.Buffers.Binary;
using System.Reflection.PortableExecutable;
using System.Runtime.InteropServices;

namespace FMMatchLens.Plugin.Memory;

internal interface IGameMatchCodeImage
{
    byte[]? Read(int rva, int count);
    bool IsExecutable(int rva, int count);
    bool TryGetFunctionRange(int rva, out int begin, out int end);
}

internal sealed record GameMatchStageResolution(int AdvanceRva, int Stage1CallRva, int DispatchRva,
    int JumpTableRva, int[] StageRvas, int InlineStage5Rva)
{
    public const string Method = "advance-dispatch-aob-v1";
}

/// <summary>Resolve only within an already identified Windows x64 advance function.</summary>
// Advance execution branches:
// 1 advances the main match simulation, including regular and extra time.
// 2 advances the penalty shootout.
// 3 advances the full-time transition and finalizes stats and ratings.
// 4 handles the interval transition and prepares play to resume.
// 5 waits for a restart using simplified clock advancement inside Advance.
internal static class GameMatchStageResolver
{
    // Keep opcodes, stage numbers, argument registers and GAME_MATCH offsets fixed.
    // FM 27.2.0 Windows Steam. Wildcard relative addresses and stack displacements;
    // validate stage1 XMM spill addressing below.
    private static readonly byte?[] Stage1 = Pattern(
        "41 80 F8 01 0F 85 ? ? ? ? 48 89 F9 89 DA E8 ? ? ? ? 88 87 7B 55 01 00");
    private static readonly byte?[] Dispatch = Pattern(
        "41 0F B6 C0 83 C0 FE 83 F8 03 0F 87 ? ? ? ? 48 8D 0D ? ? ? ? 48 63 04 81 48 01 C8 FF E0");
    private static readonly byte?[] StageCall = Pattern("48 89 F9 E8 ? ? ? ? E9 ? ? ? ?");
    private static readonly byte?[] Inline5 = Pattern(
        "8B 87 FC 54 01 00 39 87 D4 52 01 00 0F 8E ? ? ? ? FF 87 74 54 01 00 FF C0 89 87 FC 54 01 00");
    private static readonly byte?[][] Entries =
    {
        // Stage1 saves XMM13/12; validate the wildcarded ModRM addressing
        // bits separately below.
        Pattern("41 57 41 56 41 55 41 54 56 57 55 53 B8 ? ? ? ? E8 ? ? ? ? 48 29 C4 44 0F 29 ? 24 ? ? ? ? 44 0F 29 ? 24 ? ? ? ?"),
        Pattern("41 57 41 56 41 55 41 54 56 57 55 53 B8 ? ? ? ? E8 ? ? ? ? 48 29 C4 0F 29 B4 24 ? ? ? ? 48 89 CE 48 8B 05 ? ? ? ? 48 31 E0"),
        Pattern("41 57 41 56 56 57 53 48 83 EC 50 48 89 CE 48 8B 05 ? ? ? ? 48 31 E0 48 89 44 24 48 4C 8D B1 C0 52 01 00"),
        Pattern("41 57 41 56 56 57 53 48 83 EC 60 0F 29 74 24 50 48 89 CE 48 8B 05 ? ? ? ? 48 31 E0 48 89 44 24 48 48 8B 89 F0 2E 01 00")
    };

    internal static bool TryResolve(nint module, string path, int advanceRva,
        out GameMatchStageResolution resolution, out string failure)
    {
        resolution = null!;
        failure = "stage resolution supports Windows x64 PE images only";
        if (MacNative.IsMacOS || RuntimeInformation.ProcessArchitecture != Architecture.X64) return false;
        using var stream = File.Open(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        using var pe = new PEReader(stream);
        if (pe.PEHeaders.CoffHeader.Machine != System.Reflection.PortableExecutable.Machine.Amd64 ||
            pe.PEHeaders.PEHeader is not { Magic: PEMagic.PE32Plus } header) return false;
        return TryResolve(new LoadedImage(module, header.SizeOfImage, pe.PEHeaders.SectionHeaders.ToArray()),
            advanceRva, out resolution, out failure);
    }

    // Also used against on-disk historical images and negative test fixtures.
    internal static bool TryResolve(IGameMatchCodeImage image, int advanceRva,
        out GameMatchStageResolution resolution, out string failure)
    {
        resolution = null!;
        failure = "advance is not an executable unwind function entry within the scan limit";
        if (advanceRva <= 0 || !image.TryGetFunctionRange(advanceRva, out var begin, out var end) ||
            begin != advanceRva || end <= begin || (long)end - begin > 0x4000 ||
            !image.IsExecutable(begin, end - begin)) return false;
        var code = image.Read(begin, end - begin);
        if (code is null || code.Length != end - begin) { failure = "unable to read advance body"; return false; }
        var first = Find(code, Stage1);
        var dispatch = Find(code, Dispatch);
        if (first < 0 || dispatch < 0)
        {
            failure = $"advance stage signatures missing or ambiguous (stage1={first}, dispatch={dispatch})";
            return false;
        }
        try
        {
            // The stage1 != 1 branch must reach this exact 2..5 dispatch.
            if (Relative(begin + first + 4, code.AsSpan(first + 4), 2, 6) != begin + dispatch)
            { failure = "stage1 branch does not reach the stage2..5 dispatcher"; return false; }
            var storeRva = checked(begin + first + 20);
            var tableRva = Relative(begin + dispatch + 16, code.AsSpan(dispatch + 16), 3, 7);
            var table = image.Read(tableRva, 16);
            if (table is null || table.Length != 16) { failure = "unable to read four-entry stage jump table"; return false; }
            var targets = new int[4];
            targets[0] = Relative(begin + first + 15, code.AsSpan(first + 15), 1, 5);
            var branches = new int[4];
            for (var index = 0; index < 4; index++)
            {
                var branch = checked(tableRva + BinaryPrimitives.ReadInt32LittleEndian(table.AsSpan(index * 4, 4)));
                branches[index] = branch;
                var offset = branch - begin;
                if (offset < 0 || offset >= code.Length)
                { failure = $"stage{index + 2} jump target is outside advance"; return false; }
                if (index == 3)
                {
                    if (!Matches(code.AsSpan(offset), Inline5))
                    { failure = "stage5 inline tick/wait signature differs"; return false; }
                    continue;
                }
                if (!Matches(code.AsSpan(offset), StageCall) ||
                    Relative(branch + 8, code.AsSpan(offset + 8), 1, 5) != storeRva)
                { failure = $"stage{index + 2} call/argument/return-join signature differs"; return false; }
                targets[index + 1] = Relative(branch + 3, code.AsSpan(offset + 3), 1, 5);
            }
            if (branches.Distinct().Count() != 4 || targets.Distinct().Count() != 4)
            { failure = "stage branches or callees alias one another"; return false; }
            for (var i = 0; i < targets.Length; i++)
            {
                var target = targets[i];
                if (target >= begin && target < end || !image.TryGetFunctionRange(target, out var targetBegin, out var targetEnd) ||
                    targetBegin != target || targetEnd <= target || !image.IsExecutable(target, targetEnd - target))
                { failure = $"stage{i + 1} target 0x{target:X} is not a separate executable unwind function entry"; return false; }
                var entry = image.Read(target, Entries[i].Length);
                if (targetEnd - target < Entries[i].Length || entry is null || !Matches(entry, Entries[i]))
                { failure = $"stage{i + 1} target 0x{target:X} entry signature differs (ABI/order guard)"; return false; }
                // Only the ModRM register bits may vary: retain mod=10 and r/m=100
                // for both [rsp + disp32] spills (the fixed SIB byte is 0x24).
                if (i == 0 && ((entry[28] & 0xC7) != 0x84 || (entry[37] & 0xC7) != 0x84))
                { failure = $"stage1 target 0x{target:X} XMM spill addressing differs"; return false; }
            }
            resolution = new(begin, begin + first + 15, begin + dispatch, tableRva, targets, branches[3]);
            failure = string.Empty;
            return true;
        }
        catch (OverflowException)
        {
            failure = "stage relative address arithmetic overflow";
            return false;
        }
    }

    private static int Relative(int instruction, ReadOnlySpan<byte> bytes, int displacement, int length) =>
        checked(instruction + length + BinaryPrimitives.ReadInt32LittleEndian(bytes.Slice(displacement, 4)));

    private static byte?[] Pattern(string pattern) => pattern.Split(' ')
        .Select(token => token == "?" ? (byte?)null : Convert.ToByte(token, 16)).ToArray();

    private static bool Matches(ReadOnlySpan<byte> bytes, byte?[] pattern)
    {
        if (bytes.Length < pattern.Length) return false;
        for (var i = 0; i < pattern.Length; i++)
            if (pattern[i] is { } b && bytes[i] != b) return false;
        return true;
    }

    // -2 represents ambiguity; even two otherwise valid dispatchers are rejected.
    private static int Find(ReadOnlySpan<byte> bytes, byte?[] pattern)
    {
        var found = -1;
        for (var i = 0; i <= bytes.Length - pattern.Length; i++)
            if (Matches(bytes.Slice(i), pattern)) { if (found >= 0) return -2; found = i; }
        return found;
    }

    private sealed class LoadedImage(nint module, int size, SectionHeader[] sections) : IGameMatchCodeImage
    {
        public byte[]? Read(int rva, int count)
        {
            if (rva < 0 || count <= 0 || (long)rva + count > size) return null;
            var bytes = new byte[count];
            return ReadProcessMemory(GetCurrentProcess(), module + rva, bytes, (nuint)count, out var read) &&
                read == (nuint)count ? bytes : null;
        }

        public bool IsExecutable(int rva, int count) => rva >= 0 && count > 0 && (long)rva + count <= size &&
            sections.Any(s => (s.SectionCharacteristics & SectionCharacteristics.MemExecute) != 0 &&
                rva >= s.VirtualAddress && (long)rva + count <= (long)s.VirtualAddress + s.VirtualSize);

        public bool TryGetFunctionRange(int rva, out int begin, out int end) =>
            GamePluginBuildCatalog.TryGetFunctionRange(module, rva, out begin, out end);
    }

    [DllImport("kernel32.dll")] private static extern nint GetCurrentProcess();
    [DllImport("kernel32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool ReadProcessMemory(nint process, nint address, [Out] byte[] buffer, nuint size, out nuint bytesRead);
}
