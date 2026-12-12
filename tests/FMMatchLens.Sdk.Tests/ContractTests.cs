using System.Diagnostics.CodeAnalysis;
using System.Reflection;
using FMMatchLens.Contracts;
using Xunit;

[assembly: CollectionBehavior(DisableTestParallelization = true)]

public class ContractTests
{
    [Fact]
    public void SingleRegistrationAndStaleRelease()
    {
        var provider = new Stub();
        var winners = new System.Collections.Concurrent.ConcurrentBag<IDisposable>();
        Parallel.For(0, 32, _ =>
        {
            try { winners.Add(LensApi.RegisterProvider(provider)); }
            catch (InvalidOperationException) { }
        });
        using var first = Assert.Single(winners);
        Assert.Same(provider, LensApi.TryGetProvider());
        first.Dispose();
        var replacement = new Stub();
        using var second = LensApi.RegisterProvider(replacement);
        first.Dispose();
        Assert.Same(replacement, LensApi.TryGetProvider());
        second.Dispose();
        Assert.Null(LensApi.TryGetProvider());
    }

    [Fact]
    public void PublicApiIsStable()
    {
        var assembly = typeof(LensApi).Assembly;
        Assert.Equal(new Version(1, 0, 0, 0), assembly.GetName().Version);
        Assert.All(assembly.GetReferencedAssemblies(), a => Assert.StartsWith("System.", a.Name));
        const BindingFlags flags = BindingFlags.Public | BindingFlags.Instance | BindingFlags.Static | BindingFlags.DeclaredOnly;
        var signatures = assembly.GetExportedTypes().SelectMany(type => type.GetMembers(flags)
            .Where(m => m is MethodInfo or ConstructorInfo or FieldInfo)
            .Select(m => $"{type.Name} {m}" + (m is FieldInfo { IsLiteral: true } f ? $" = {f.GetRawConstantValue()}" : ""))
            .Append($"{type.Name} : {type.BaseType} {string.Join(",", type.GetInterfaces().Select(t => t.Name).Order())}".TrimEnd()))
            .Order(StringComparer.Ordinal).ToArray();
        // Only the generated comparison is written. Updating the baseline requires an explicit review.
        File.WriteAllLines(Path.Combine(AppContext.BaseDirectory, "PublicApi.actual"), signatures);
        Assert.Equal(File.ReadAllLines(Path.Combine(AppContext.BaseDirectory, "PublicApi.txt")), signatures);
    }

    private sealed class Stub : ILensMatchDataProvider
    {
        public int ApiMajorVersion => LensApi.MajorVersion;
        public int ApiMinorVersion => LensApi.MinorVersion;
        public LensCapabilities Capabilities => LensCapabilities.None;
        public LensStatus Status => throw new NotSupportedException();
        public bool TryGetLatestSummary([NotNullWhen(true)] out SummarySnapshot? snapshot) { snapshot = null; return false; }
        public bool TryGetLatestMotion([NotNullWhen(true)] out MotionSnapshot? snapshot) { snapshot = null; return false; }
        public ILensSubscription SubscribeSummary(Action<SummarySnapshot> callback, SummarySubscriptionOptions? options) =>
            throw new NotSupportedException();
        public ILensSubscription SubscribeLifecycle(Action<LensStatus> callback, SubscriptionOptions? options) =>
            throw new NotSupportedException();
    }
}
