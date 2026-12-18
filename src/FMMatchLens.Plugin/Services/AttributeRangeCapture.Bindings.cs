using FMMatchLens.Contracts;
using FMMatchLens.Plugin.Diagnostics;
using Il2CppInterop.Runtime.InteropTypes;

namespace FMMatchLens.Plugin.Services;

internal static partial class AttributeRangeCapture
{
    private static readonly string[] AttributeNames =
    [
        "Corners", "Crossing", "Dribbling", "Finishing", "FirstTouch", "FreeKicks", "Heading", "LongShots",
        "LongThrows", "Marking", "Passing", "PenaltyTaking", "Tackling", "Technique",
        "Aggression", "Anticipation", "Bravery", "Composure", "Concentration", "Decisions", "Determination",
        "Flair", "Leadership", "Movement", "Positioning", "Teamwork", "Vision", "WorkRate",
        "Acceleration", "Agility", "Balance", "JumpingReach", "NaturalFitness", "Pace", "Stamina", "Strength",
        "AerialReach", "CommandOfArea", "Communication", "Eccentricity", "Handling", "Kicking", "OneOnOnes",
        "Reflexes", "RushingOut", "TendencyToPunch", "Throwing"
    ];

    private static Capture? _current;
    private static IEnumerator<Func<bool>>? _work;
    private static long _deadline;
    private static nint _bindingSubsystem;
    private static nint _humanReference;
    private static GameScoutingBindings? _gameBindings;
    private static volatile bool _bindingsUnavailable;

    private static void PumpBindings()
    {
        try
        {
            if (_current is null)
            {
                if (!LivePending.TryDequeue(out _current) && !Pending.TryDequeue(out _current)) return;
                _deadline = Environment.TickCount64 + 90_000;
            }
            if (Environment.TickCount64 >= _deadline)
            {
                Finish();
                return;
            }

            var game = _gameBindings ??= LoadBindings();
            if (game is null)
            {
                Finish(discard: true);
                return;
            }
            var bindings = game.GetSubsystem();
            var human = bindings is null ? null : game.ReadHuman(bindings);
            nint humanReference = human is null ? 0 : game.ReferencePointer(human);
            if (_work is null)
            {
                if (bindings is null || human is null || humanReference == IntPtr.Zero)
                {
                    if (Environment.TickCount64 - _current.QueuedAt >= 90_000) Finish();
                    return;
                }
                _bindingSubsystem = bindings.Pointer;
                _humanReference = humanReference;
                _work = Collect(_current, game, bindings, human).GetEnumerator();
            }
            else if (bindings?.Pointer != _bindingSubsystem || humanReference != _humanReference)
            {
                Finish(discard: true);
                return;
            }
            else if (!_work.Current())
            {
                return;
            }

            if (!_work.MoveNext()) Finish();
        }
        catch (Exception)
        {
            Finish();
        }
    }

    private static GameScoutingBindings? LoadBindings()
    {
        if (_bindingsUnavailable) return null;
        try { return new GameScoutingBindings(); }
        catch (Exception ex)
        {
            _bindingsUnavailable = true;
            PluginLogger.Warning($"Game scouting bindings are unavailable: {ex.GetBaseException().Message}");
            return null;
        }
    }

    private static void Finish(bool discard = false)
    {
        try { _work?.Dispose(); }
        catch (Exception) { /* The binding tree can be torn down during game shutdown. */ }
        _work = null;
        var capture = _current;
        _current = null;
        capture?.Complete(discard ? null : capture.Players);
    }

    private static IEnumerable<Func<bool>> Collect(Capture capture, GameScoutingBindings game,
        Il2CppObjectBase bindings, Il2CppObjectBase human)
    {
        using var values = new CapturedValues(game);
        var manager = values.Own(game.Copy(human));
        Il2CppObjectBase? viewerTeam = null;
        Il2CppObjectBase? mainTeam = null;
        using (var batch = new BindingBatch(game, bindings))
        {
            batch.Bind(manager, "Team", value => CopyTeam(value, out viewerTeam));
            batch.Bind(manager, "Club.MainTeam", value => CopyTeam(value, out mainTeam));
            yield return batch.Complete;
        }
        viewerTeam ??= mainTeam;
        if (viewerTeam is null) yield break;

        var contexts = new[] { ("human", manager), ("team", viewerTeam) };
        using var playerBatches = new PlayerBindingBatches();
        foreach (var page in capture.PersonIndices.Chunk(12))
        {
            using var references = new CapturedValues(game);
            var verified = new List<(uint Uid, Il2CppObjectBase Source)>();
            using (var batch = new BindingBatch(game, bindings, contexts))
            {
                foreach (var (uid, index) in page)
                {
                    var source = references.Own(game.PersonValue(index));
                    batch.Bind(source, "UniqueId", value =>
                    {
                        if (!game.TryReadInteger(value, out var actualUid) || actualUid is <= 0 or > uint.MaxValue)
                            return false;
                        if (actualUid == uid)
                            verified.Add((uid, source));
                        return true;
                    });
                }
                yield return () =>
                {
                    playerBatches.ReleaseCompleted();
                    return batch.Complete();
                };
            }

            // Advance on the attribute deadline. Texts still pending stay bound while the next player is read.
            foreach (var (uid, source) in verified)
            {
                var batch = new BindingBatch(game, bindings, contexts);
                playerBatches.Add(batch);
                var result = new Dictionary<string, PlayerAttributeRange>();
                capture.Players.Add(uid, new PlayerScouting(result));
                batch.Bind(source, "TransferValueRange.TransferValueRangeString", value =>
                {
                    var text = game.ReadText(value);
                    if (string.IsNullOrEmpty(text)) return false;
                    capture.Players[uid] = capture.Players[uid] with { TransferValueText = text };
                    return true;
                }, batch.CreateResponseGroup());
                batch.Bind(source, "ContextContractWeeklyWage.DisplayValue", value =>
                {
                    var text = game.ReadText(value);
                    if (string.IsNullOrEmpty(text)) return false;
                    capture.Players[uid] = capture.Players[uid] with { WeeklyWageText = text };
                    return true;
                }, batch.CreateResponseGroup());
                foreach (var attribute in AttributeNames)
                {
                    var prefix = $"Attribute{attribute}.Attribute";
                    batch.Bind(source, prefix + "MinValue", value => AcceptBound(game, result, attribute, value, lower: true));
                    batch.Bind(source, prefix + "MaxValue", value => AcceptBound(game, result, attribute, value, lower: false));
                }
                yield return () =>
                {
                    playerBatches.ReleaseCompleted();
                    return batch.AttributesComplete;
                };
            }
        }
        yield return playerBatches.ReleaseCompleted;

        bool CopyTeam(Il2CppObjectBase value, out Il2CppObjectBase? team)
        {
            team = game.IsNull(value) ? null : values.Own(game.Copy(value));
            return team is not null;
        }
    }

    private static bool AcceptBound(GameScoutingBindings game, Dictionary<string, PlayerAttributeRange> result,
        string name, Il2CppObjectBase value, bool lower)
    {
        if (!game.TryReadInteger(value, out var number) || number is < -1 or > 20) return false;
        int? bound = number > 0 ? (int)number : null;
        var current = result.GetValueOrDefault(name) ?? new PlayerAttributeRange(null, null, false, false);
        result[name] = lower ? current with { Min = bound, LowerReceived = true }
            : current with { Max = bound, UpperReceived = true };
        return true;
    }

    private sealed class CapturedValues(GameScoutingBindings game) : IDisposable
    {
        private readonly List<Il2CppObjectBase> _copies = new();

        public Il2CppObjectBase Own(Il2CppObjectBase value)
        {
            _copies.Add(value);
            return value;
        }

        public void Dispose()
        {
            foreach (var copy in _copies) game.DisposeValue(copy);
        }
    }

    private sealed class PlayerBindingBatches : IDisposable
    {
        private readonly List<BindingBatch> _pending = new();

        public void Add(BindingBatch batch) => _pending.Add(batch);

        public bool ReleaseCompleted()
        {
            _pending.RemoveAll(batch =>
            {
                if (!batch.Complete()) return false;
                batch.Dispose();
                return true;
            });
            return _pending.Count == 0;
        }

        public void Dispose()
        {
            foreach (var batch in _pending) batch.Dispose();
        }
    }

    private sealed class BindingBatch : IDisposable
    {
        private readonly GameScoutingBindings _game;
        private readonly Il2CppObjectBase _bindings;
        private readonly (string Name, Il2CppObjectBase Value)[] _contexts;
        private readonly object _container, _owner;
        private readonly List<(object Key, object Callback)> _requests = new();
        private readonly ScoutingBindingResponses _defaultResponses;
        private readonly List<ScoutingBindingResponses> _responseGroups = new();
        private bool _disposed;

        public BindingBatch(GameScoutingBindings game, Il2CppObjectBase bindings, (string, Il2CppObjectBase)[]? contexts = null)
        {
            _game = game;
            _bindings = bindings;
            _contexts = contexts ?? [];
            _owner = game.CreateOwner();
            _container = game.CreateContainer(bindings);
            _defaultResponses = CreateResponseGroup();
        }

        public bool AttributesComplete => _defaultResponses.Closed;

        public bool Complete()
        {
            var now = Environment.TickCount64;
            var complete = true;
            foreach (var group in _responseGroups)
                complete &= group.Complete(now);
            return complete;
        }

        public ScoutingBindingResponses CreateResponseGroup()
        {
            var group = new ScoutingBindingResponses(Environment.TickCount64);
            _responseGroups.Add(group);
            return group;
        }

        public void Bind(Il2CppObjectBase source, string path, Func<Il2CppObjectBase, bool> receive,
            ScoutingBindingResponses? responses = null)
        {
            var group = responses ?? _defaultResponses;
            var settled = false;
            group.StartRequest();
            try
            {
                var callback = _game.CreateCallback(value =>
                {
                    if (_disposed || settled || value is null || group.Closed) return;
                    try
                    {
                        if (receive(value)) Settle(received: true);
                    }
                    catch (Exception ex) { Failed(ex); }
                });
                var key = _game.Bind(_bindings, _container, source, path, _contexts, _owner, callback);
                _requests.Add((key, callback));
            }
            catch (Exception ex) { Failed(ex); }

            void Failed(Exception ex)
            {
                Settle(received: false);
                PluginLogger.Debug($"Unable to read scouting binding {path}: {ex.GetBaseException().Message}");
            }

            void Settle(bool received)
            {
                if (settled) return;
                settled = true;
                group.FinishRequest(Environment.TickCount64, received);
            }
        }

        public void Dispose()
        {
            _disposed = true;
            foreach (var (key, callback) in _requests)
            {
                try { _game.Unbind(_bindings, key, callback); }
                catch (Exception ex) { PluginLogger.Debug($"Unable to unbind scouting request: {ex.GetBaseException().Message}"); }
            }
            try { _game.Remove(_bindings, _container); }
            catch (Exception ex) { PluginLogger.Debug($"Unable to remove scouting binding batch: {ex.GetBaseException().Message}"); }
        }
    }
}

internal sealed class ScoutingBindingResponses(long started)
{
    private int _pending;
    private long? _lastResponse;
    public bool Closed { get; private set; }

    public bool Complete(long now)
    {
        Closed = Closed || _pending == 0 || now - started >= 2_500 ||
            (_lastResponse is { } response && now - response >= 400);
        return Closed;
    }

    public void StartRequest() => _pending++;

    public void FinishRequest(long now, bool received)
    {
        _pending--;
        if (received) _lastResponse = now;
    }
}
