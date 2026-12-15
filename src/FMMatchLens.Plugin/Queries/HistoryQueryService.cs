using FMMatchLens.Contracts;
using FMMatchLens.Plugin.Domain;

namespace FMMatchLens.Plugin.Queries;

internal static class HistoryQueryService
{
    public static ReadPage<FrameRecord> Read(ReadLease lease, FrameQuery query, FrozenSelection players,
        PageCursor? cursor, CancellationToken token)
    {
        var window = query.Stream == FrameStream.Window;
        var selection = Select(lease, query, players, cursor, "sdk", token);
        var page = new List<FrameRecord>(query.Limit);
        TacticalSnapshot? previous = null;
        TacticsSnapshot? tactics = null;
        bool Include(LensCapabilities module) => (query.Modules & module) != 0;

        foreach (var row in selection.Items)
        {
            token.ThrowIfCancellationRequested();
            var change = row.Change;
            var frame = change.Frame;
            var source = MatchView.Stamp(frame, MatchView.ToStatus(change.Version, LensAvailability.Ready));
            var selected = players.Unfiltered ? frame.Players : frame.Players.Where(players.Player).ToArray();
            if (Include(LensCapabilities.Tactics) && !ReferenceEquals(previous, frame.Tactics))
            {
                previous = frame.Tactics;
                tactics = previous == null ? null : MatchView.ProjectTactics(previous);
            }
            page.Add(new(source, window ? FrameOperation.Window : change.ReplaceTail ? FrameOperation.ReplaceTail : FrameOperation.Append,
                !window && change.ReplaceTail ? change.Version.FrameRevision - 1L : null, change.MissingTicksBefore,
                Include(LensCapabilities.Summary) ? MatchView.ProjectSummary(frame, source) : null,
                Include(LensCapabilities.Motion) ? MatchView.ProjectMotion(frame, source, selected) : null,
                Include(LensCapabilities.Statistics) ? MatchView.ProjectStatistics(frame, selected) : null,
                Include(LensCapabilities.Ratings) ? MatchView.ProjectRatings(frame, selected) : null,
                tactics, Include(LensCapabilities.Momentum) ? new(Points(frame.Momentum), Points(frame.RollingMomentum)) : null));
        }
        return new(page.AsReadOnly(), selection.Through, selection.NextCursor, selection.ResumeCursor);
    }

    internal readonly record struct Selected(FrameChange Change, int Next, string Key);

    internal static ReadPage<Selected> Select(ReadLease lease, FrameQuery query, FrozenSelection players,
        PageCursor? cursor, string profile, CancellationToken token, int maxFrames = 256)
    {
        var window = query.Stream == FrameStream.Window;
        if (!Enum.IsDefined(query.Stream) || query.Limit < 1 || query.Limit > maxFrames ||
            query.FromTick < 0 || query.ToTick < query.FromTick || query.Stride is < 1 or > 1000 ||
            (!window && (query.FromTick != 0 || query.ToTick != int.MaxValue || query.Stride != 1)))
            throw new ArgumentOutOfRangeException(nameof(query));

        var key = Key(query, players, profile);
        var frames = lease.Session.Frames;
        int end = lease.View.Head.Version.FrameRevision;
        if (window) end = LowerBound(frames, end, (long)query.ToTick + 1);
        int next = window && cursor == null
            ? LowerBound(frames, end, query.FromTick)
            : lease.Start(cursor, key, end, !window);
        var page = new List<Selected>(query.Limit);
        while (next < end && page.Count < query.Limit)
        {
            token.ThrowIfCancellationRequested();
            var change = frames[next++];
            if (window)
            {
                // Collapse successive observations of one tick before applying stride.
                while (next < end && frames[next].ReplaceTail) change = frames[next++];
                for (int skipped = 1; skipped < query.Stride && next < end; ++skipped)
                {
                    token.ThrowIfCancellationRequested();
                    ++next;
                    while (next < end && frames[next].ReplaceTail) ++next;
                }
            }
            page.Add(new(change, next, key));
        }
        return lease.Page(page, next, end, key, window ? null : key, end);
    }

    private static IReadOnlyList<MomentumPoint> Points(IReadOnlyList<MomentumTickData> points) =>
        Array.AsReadOnly(points.Select(p => new MomentumPoint(p.Value, p.TimeTicks, p.HomeWeight, p.AwayWeight)).ToArray());

    private static string Key(FrameQuery query, FrozenSelection players, string profile) =>
        FormattableString.Invariant($"frames:{query.Stream}:{query.FromTick}:{query.ToTick}:{query.Stride}:{(ulong)query.Modules}:{players.Key}:{profile}");

    internal static PageCursor Resume(ReadLease lease, string profile, int offset) =>
        new(lease.Token, Key(new FrameQuery(), FrozenSelection.All, profile), offset, true);

    private static int LowerBound(AppendIndex<FrameChange> frames, int end, long tick)
    {
        int start = 0;
        while (start < end)
        {
            int mid = start + (end - start) / 2;
            if (frames[mid].Frame.Tick < tick) start = mid + 1;
            else end = mid;
        }
        return start;
    }
}
