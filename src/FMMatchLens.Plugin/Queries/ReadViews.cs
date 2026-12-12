using FMMatchLens.Contracts;

namespace FMMatchLens.Plugin.Queries;

internal sealed partial class MatchQueryService
{
    private readonly Func<long> _clock;
    private readonly List<ReadLease> _leases = new();

    internal void Prune()
    {
        lock (_gate)
        {
            while (_leases.Count != 0 && _leases[0].Expires <= _clock()) _leases.RemoveAt(0);
        }
    }

    internal ReadView OpenView()
    {
        lock (_gate)
        {
            var current = Current;
            if (current.Status.Availability != LensAvailability.Ready) throw new LensReadException(ReadFailure.Unavailable);
            if (current.Head.Session == null) throw new LensReadException(ReadFailure.NoSession);
            long now = _clock();
            _leases.RemoveAll(x => x.Expires <= now);
            if (_leases.LastOrDefault() is { } prior && ReferenceEquals(prior.View, current) && prior.Expires - now > 15_000)
                return prior.Token;
            if (_leases.Count == 16) _leases.RemoveAt(0);
            var lease = new ReadLease(current, now + 30_000);
            _leases.Add(lease);
            return lease.Token;
        }
    }

    internal ReadLease Resolve(ReadView token)
    {
        ArgumentNullException.ThrowIfNull(token);
        lock (_gate)
        {
            var current = Current;
            if (current.Status.Availability != LensAvailability.Ready) throw new LensReadException(ReadFailure.Unavailable);
            if (current.Status.SessionId != token.Through.SessionId) throw new LensReadException(ReadFailure.SessionChanged);
            var lease = _leases.Find(x => ReferenceEquals(x.Token, token));
            if (lease == null || lease.Expires <= _clock())
            {
                if (lease != null) _leases.Remove(lease);
                throw new LensReadException(ReadFailure.CursorExpired);
            }
            return lease;
        }
    }
}

internal sealed class ReadLease
{
    private int[]? _latestEvents;
    public MatchView View { get; }
    public ReadView Token { get; }
    public long Expires { get; }
    public SessionIndex Session => View.Head.Session!;

    public ReadLease(MatchView view, long expires)
    {
        View = view;
        Token = new(view.Status);
        Expires = expires;
    }

    public int Start(PageCursor? cursor, string key, int end, bool allowResume)
    {
        if (cursor == null) return 0;
        if (cursor.View.Through.SessionId != Token.Through.SessionId)
            throw new LensReadException(ReadFailure.SessionChanged);
        if (cursor.Query != key || cursor.Offset > end ||
            (cursor.Resume ? !allowResume || cursor.View.Through.Revision > Token.Through.Revision
                           : !ReferenceEquals(cursor.View, Token)))
            throw new LensReadException(ReadFailure.InvalidCursor);
        return cursor.Offset;
    }

    public ReadPage<T> Page<T>(List<T> results, int offset, int end, string key, string? resumeKey, int resumeAt)
    {
        var more = offset < end;
        return new(results.AsReadOnly(), Token.Through, more ? new(Token, key, offset, false) : null,
            !more && resumeKey != null ? new(Token, resumeKey, resumeAt, true) : null);
    }

    // A snapshot needs the final revision of each event at this watermark.
    // Retain ordinals only. Never read the mutable reconciler or future revisions.
    public int[] LatestEventOrdinals(CancellationToken token)
    {
        if (Volatile.Read(ref _latestEvents) is { } cached) return cached;
        var latest = new Dictionary<int, int>();
        var changes = Session.Events;
        for (int i = 0; i < View.Head.Version.EventSequence; ++i)
        {
            token.ThrowIfCancellationRequested();
            latest[changes[i].Update.SequenceIndex] = i;
        }
        var ordinals = latest.Values.OrderBy(i => changes[i].Update.Event.Tick)
            .ThenBy(i => changes[i].Update.SequenceIndex).ToArray();
        token.ThrowIfCancellationRequested();
        return Interlocked.CompareExchange(ref _latestEvents, ordinals, null) ?? ordinals;
    }
}
