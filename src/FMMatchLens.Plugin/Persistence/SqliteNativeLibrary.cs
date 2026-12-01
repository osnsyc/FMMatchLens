using System.Runtime.InteropServices;
namespace FMMatchLens.Plugin.Persistence;
internal static class SqliteNativeLibrary
{
    private static readonly Lazy<bool> Ready = new(Initialize);
    private static MemoryUsed? _memoryUsed;
    private static MemoryHighwater? _memoryHighwater;
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    private delegate long MemoryUsed();
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    private delegate long MemoryHighwater(int reset);
    internal static object MemoryUsage() => new
    {
        allocatedBytes = _memoryUsed?.Invoke(),
        peakAllocatedBytes = _memoryHighwater?.Invoke(0),
        scope = "shared SQLite native library, excluding managed objects and OS filesystem cache"
    };
    internal static void EnsureLoaded() => _ = Ready.Value;
    // BepInEx does not necessarily probe NuGet's runtimes directory as a normal app host would.
    private static bool Initialize()
    {
        var os = OperatingSystem.IsWindows() ? "win" : OperatingSystem.IsMacOS() ? "osx" : OperatingSystem.IsLinux() ? "linux" : "unsupported";
        var arch = RuntimeInformation.ProcessArchitecture.ToString().ToLowerInvariant();
        if (!(os == "win" && arch == "x64"))
            throw new PlatformNotSupportedException($"SQLite runtime {os}-{arch} is not bundled.");
        var file = os == "win" ? "e_sqlite3.dll" : os == "osx" ? "libe_sqlite3.dylib" : "libe_sqlite3.so";
        var path = Path.Combine(Path.GetDirectoryName(typeof(ArchiveDatabase).Assembly.Location)!, "native", $"{os}-{arch}", file);
        if (!File.Exists(path)) throw new FileNotFoundException("Bundled SQLite native library is missing. Install the complete plugin directory.", path);
        if (File.Exists(path))
        {
            var handle = NativeLibrary.Load(path);
            if (NativeLibrary.TryGetExport(handle, "sqlite3_memory_used", out var used))
                _memoryUsed = Marshal.GetDelegateForFunctionPointer<MemoryUsed>(used);
            if (NativeLibrary.TryGetExport(handle, "sqlite3_memory_highwater", out var peak))
                _memoryHighwater = Marshal.GetDelegateForFunctionPointer<MemoryHighwater>(peak);
            try { NativeLibrary.SetDllImportResolver(typeof(SQLitePCL.SQLite3Provider_e_sqlite3).Assembly,
                (name, _, _) => name == "e_sqlite3" ? handle : IntPtr.Zero); }
            catch (InvalidOperationException) { /* A provider resolver was already registered. */ }
        }
        SQLitePCL.Batteries_V2.Init();
        return true;
    }

}
