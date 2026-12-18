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
    private static IEnumerator<BindingBatch>? _work;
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
            else if (!_work.Current.Complete)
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

    private static IEnumerable<BindingBatch> Collect(Capture capture, GameScoutingBindings game,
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
            yield return batch;
        }
        viewerTeam ??= mainTeam;
        if (viewerTeam is null) yield break;

        var contexts = new[] { ("human", manager), ("team", viewerTeam) };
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
                yield return batch;
            }

            // Issue one player's attribute requests per batch to bound the work per frame.
            foreach (var (uid, source) in verified)
            {
                using var batch = new BindingBatch(game, bindings, contexts);
                var result = new Dictionary<string, PlayerAttributeRange>();
                capture.Players.Add(uid, result);
                foreach (var attribute in AttributeNames)
                {
                    var prefix = $"Attribute{attribute}.Attribute";
                    batch.Bind(source, prefix + "MinValue", value => AcceptBound(game, result, attribute, value, lower: true));
                    batch.Bind(source, prefix + "MaxValue", value => AcceptBound(game, result, attribute, value, lower: false));
                }
                yield return batch;
            }
        }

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

    private sealed class BindingBatch : IDisposable
    {
        private readonly GameScoutingBindings _game;
        private readonly Il2CppObjectBase _bindings;
        private readonly (string Name, Il2CppObjectBase Value)[] _contexts;
        private readonly object _container, _owner;
        private readonly List<(object Key, object Callback)> _requests = new();
        private readonly long _started = Environment.TickCount64;
        private int _answered;
        private long _lastAnswer;
        private Exception? _callbackError;
        private bool _disposed;

        public BindingBatch(GameScoutingBindings game, Il2CppObjectBase bindings, (string, Il2CppObjectBase)[]? contexts = null)
        {
            _game = game;
            _bindings = bindings;
            _contexts = contexts ?? [];
            _owner = game.CreateOwner();
            _container = game.CreateContainer(bindings);
        }

        public bool Complete
        {
            get
            {
                if (_callbackError is not null) throw new InvalidOperationException("Game binding response could not be read.", _callbackError);
                var now = Environment.TickCount64;
                return _answered == _requests.Count || now - _started >= 2_500 ||
                    (_lastAnswer > 0 && now - _lastAnswer >= 400);
            }
        }

        public void Bind(Il2CppObjectBase source, string path, Func<Il2CppObjectBase, bool> receive)
        {
            var answered = false;
            var callback = _game.CreateCallback(value =>
            {
                if (_disposed || answered || value is null) return;
                try
                {
                    if (!receive(value)) return;
                }
                catch (Exception ex) { _callbackError ??= ex; }
                answered = true;
                _answered++;
                _lastAnswer = Environment.TickCount64;
            });
            var key = _game.Bind(_bindings, _container, source, path, _contexts, _owner, callback);
            _requests.Add((key, callback));
        }

        public void Dispose()
        {
            _disposed = true;
            try
            {
                foreach (var (key, callback) in _requests) _game.Unbind(_bindings, key, callback);
            }
            finally
            {
                _game.Remove(_bindings, _container);
            }
        }
    }
}
