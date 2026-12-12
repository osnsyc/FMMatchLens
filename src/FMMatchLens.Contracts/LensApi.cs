using System.Diagnostics.CodeAnalysis;

namespace FMMatchLens.Contracts;

/// <summary>Process-local discovery. Install exactly one Contracts assembly with the host.</summary>
public static partial class LensApi
{
    private static Registration? _registration;

    public static ILensMatchDataProvider? TryGetProvider() => Volatile.Read(ref _registration)?.Provider;

    /// <summary>Host-only. This registry is not a security boundary.</summary>
    internal static IDisposable RegisterProvider(ILensMatchDataProvider provider)
    {
        ArgumentNullException.ThrowIfNull(provider);
        var registration = new Registration(provider);
        if (Interlocked.CompareExchange(ref _registration, registration, null) is not null)
            throw new InvalidOperationException("A Lens provider is already registered in this Contracts instance.");
        return registration;
    }

    private sealed class Registration(ILensMatchDataProvider provider) : IDisposable
    {
        public ILensMatchDataProvider Provider { get; } = provider;
        public void Dispose() => Interlocked.CompareExchange(ref _registration, null, this);
    }
}

/// <summary>Read-only managed data. Queries never read game memory. Callbacks run on Unity Update by default.</summary>
public interface ILensMatchDataProvider
{
    int ApiMajorVersion { get; }
    int ApiMinorVersion { get; }
    LensCapabilities Capabilities { get; }
    LensStatus Status { get; }
    bool TryGetLatestSummary([NotNullWhen(true)] out SummarySnapshot? snapshot);
    bool TryGetLatestMotion([NotNullWhen(true)] out MotionSnapshot? snapshot);
    ILensSubscription SubscribeSummary(Action<SummarySnapshot> callback, SummarySubscriptionOptions? options = null);
    ILensSubscription SubscribeLifecycle(Action<LensStatus> callback, SubscriptionOptions? options = null);
}

/// <summary>
/// Dispose cancels queued callbacks and, outside SDK callbacks, waits for an in-flight callback.
/// When called from an SDK callback, existing callbacks may finish without waiting on each other.
/// </summary>
public interface ILensSubscription : IDisposable
{
    SubscriptionDiagnostics GetDiagnostics();
}
