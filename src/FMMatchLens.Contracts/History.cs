namespace FMMatchLens.Contracts;

public enum ReadFailure { Unavailable, NoSession, SessionChanged, CursorExpired, InvalidCursor, Busy, ArchiveNotFound, AmbiguousArchive }

public sealed class LensReadException : InvalidOperationException
{
    public ReadFailure Failure { get; }
    public LensReadException(ReadFailure failure) : base(failure.ToString()) => Failure = failure;
}

/// <summary>A short-lived lease on a single published revision. Does not root the host or game data.</summary>
public sealed class ReadView
{
    public LensStatus Through { get; }
    internal ReadView(LensStatus through) => Through = through;
}

/// <summary>Opaque and reusable. A next cursor is scoped to its view. Resume cursors target a later view in the same session.</summary>
public sealed class PageCursor
{
    internal ReadView View { get; }
    internal string Query { get; }
    internal int Offset { get; }
    internal bool Resume { get; }

    internal PageCursor(ReadView view, string query, int offset, bool resume)
    {
        View = view;
        Query = query;
        Offset = offset;
        Resume = resume;
    }
}

public sealed record ReadPage<T>(IReadOnlyList<T> Items, LensStatus Through, PageCursor? NextCursor, PageCursor? ResumeCursor)
{
    public bool HasMore => NextCursor != null;
}

public interface IReadViewSource
{
    ReadView OpenReadView();
    Task<LensSnapshot> ReadSnapshotAtAsync(ReadView view, SnapshotRequest request, CancellationToken cancellationToken = default);
}

public enum FrameStream { Changes, Window }
public enum FrameOperation { Append, ReplaceTail, Window }

public sealed class FrameQuery
{
    public FrameStream Stream { get; init; }
    public int FromTick { get; init; }
    public int ToTick { get; init; } = int.MaxValue;
    public int Stride { get; init; } = 1;
    public int Limit { get; init; } = 64;
    public LensCapabilities Modules { get; init; } = LensCapabilities.Summary | LensCapabilities.Motion;
    public PlayerSelection? Selection { get; init; }
}

/// <summary>Source describes the accepted frame. Through on the page describes the frozen upper bound.
/// MomentumDelta contains samples keyed by TimeTicks. A replacement supersedes the prior tick in full.</summary>
public sealed record FrameRecord(SnapshotSource Source, FrameOperation Operation, long? ReplacesRevision,
    int MissingTicksBefore, SummarySnapshot? Summary, MotionSnapshot? Motion, StatisticsSnapshot? Statistics,
    RatingsSnapshot? Ratings, TacticsSnapshot? Tactics, MomentumSnapshot? MomentumDelta);

public interface IHistoryReader : IReadViewSource
{
    Task<ReadPage<FrameRecord>> ReadFramesAsync(ReadView view, FrameQuery query,
        PageCursor? cursor = null, CancellationToken cancellationToken = default);
}

public enum EventStream { Snapshot, Updates }

public sealed class EventQuery
{
    public EventStream Stream { get; init; }
    public int Limit { get; init; } = 64;
    public EventFilter? Filter { get; init; }
}

public interface IEventReader : IReadViewSource
{
    Task<ReadPage<MatchEventNotification>> ReadEventsAsync(ReadView view, EventQuery query,
        PageCursor? cursor = null, CancellationToken cancellationToken = default);
}
