using FMMatchLens.Plugin.Domain;
using FMMatchLens.Plugin.Diagnostics;
using FMMatchLens.Plugin.Memory;
using FMMatchLens.Plugin.Queries;
using System.Diagnostics;
using ScoutingPlayers = System.Collections.Generic.Dictionary<uint, FMMatchLens.Plugin.Services.PlayerScouting>;

namespace FMMatchLens.Plugin.Services;

/// <summary>
/// Chunked storage for the current animated match, with a replaceable final tick.
/// The final frame remains available after the terminal native state is observed.
/// </summary>
internal sealed class RealtimeMatchTimeline
{
    private const long MetadataRefreshIntervalMilliseconds = 1_000;
    private readonly object _gate = new();
    private readonly MatchArchiveStore _archives;
    private readonly GameGraphicsResolver _graphicsAssets;
    private readonly bool _retainFrames;
    private long _appendTicks, _appendCalls, _appendMaxTicks;
    private readonly MomentumEventReconciler _momentumEventReconciler = new(PluginLogger.Warning);
    private int _frameCount;
    private int _lastTick = -1;
    private long _missingTickCount;
    private long _duplicateTickCount;
    private long _outOfOrderTickCount;
    private long _momentumNativeTailChanges;
    private int _momentumMaxBackfillDepth;
    private nint _sourceMatchAddress;
    private string _status = "waiting";
    private string? _matchId;
    private long _startedUnixMilliseconds;
    private RealtimeTickFrame? _current;
    private RealtimeMatchMetadata? _metadata;
    private LiveScouting? _liveScouting;
    private bool _hasCompleteMetadata;
    private bool _pomRecorded;
    private long _lastMetadataRefreshTimestamp;

    internal LiveReadStore? Reads { get; }

    public RealtimeMatchTimeline(MatchArchiveStore archives, GameGraphicsResolver graphicsAssets,
        bool retainFrames = true, bool publishReads = true)
    {
        _archives = archives;
        _graphicsAssets = graphicsAssets;
        _retainFrames = retainFrames;
        if (retainFrames && publishReads) Reads = new LiveReadStore();
    }

    internal RealtimeMatchTimeline CreateBackgroundMatchTimeline() => new(_archives.CreateBackgroundMatchStore(), _graphicsAssets, false);

    internal RealtimeMatchTimeline CreateMode1MatchTimeline() => new(_archives.CreateMode1MatchStore(), _graphicsAssets, false);

    internal void DiscardBackgroundMatch()
    {
        if (_retainFrames) throw new InvalidOperationException("Cannot discard the live timeline.");
        lock (_gate) { _archives.DiscardCurrent(); _archives.Dispose(); ResetLocked(); _status = "interrupted"; }
    }

    internal void CloseBackgroundMatch() { if (!_retainFrames) _archives.Dispose(); }
    internal string? CompletedArchivePath => _archives.LastCompletedPath;
    internal ArchivePerformanceSnapshot? CompletedArchivePerformance => _archives.LastArchivePerformance;
    internal object AppendPerformance => new
    {
        AppendCalls = Interlocked.Read(ref _appendCalls),
        AppendTotalMs = Interlocked.Read(ref _appendTicks) * (1000d / Stopwatch.Frequency),
        AppendMaxMs = Volatile.Read(ref _appendMaxTicks) * (1000d / Stopwatch.Frequency)
    };

    public bool NeedsPlayerMetadata
    {
        get
        {
            lock (_gate)
            {
                return !_hasCompleteMetadata ||
                       Environment.TickCount64 - _lastMetadataRefreshTimestamp >= MetadataRefreshIntervalMilliseconds;
            }
        }
    }

    public void Begin(nint sourceMatchAddress)
    {
        if (sourceMatchAddress == default)
        {
            return;
        }

        lock (_gate)
        {
            // Native GAME_MATCH storage is commonly reused. The same address is
            // a new match once the previous capture has ended or been interrupted.
            if (_sourceMatchAddress == sourceMatchAddress && _status == "live")
            {
                return;
            }

            ResetLocked();
            _sourceMatchAddress = sourceMatchAddress;
            _startedUnixMilliseconds = Math.Max(_startedUnixMilliseconds + 1, DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
            _matchId = _retainFrames ? $"match-{_startedUnixMilliseconds}" : $"pending-background-{Guid.NewGuid():N}";
            _status = "live";
            _archives.Begin(_matchId, _startedUnixMilliseconds);
            Reads?.Begin(_matchId);
        }
    }

    public bool Append(RawRealtimeTickFrame raw)
    {
        if (!PluginLogger.IsDebugEnabled) return AppendCore(raw);

        var started = Stopwatch.GetTimestamp();
        try { return AppendCore(raw); }
        finally
        {
            var ticks = Stopwatch.GetTimestamp() - started;
            Interlocked.Add(ref _appendTicks, ticks);
            Interlocked.Increment(ref _appendCalls);
            long previous;
            do { previous = Volatile.Read(ref _appendMaxTicks); }
            while (ticks > previous && Interlocked.CompareExchange(ref _appendMaxTicks, ticks, previous) != previous);
        }
    }

    private bool AppendCore(RawRealtimeTickFrame raw)
    {
        lock (_gate)
        {
            if (_status != "live" || raw.MatchAddress != _sourceMatchAddress || _matchId is null)
            {
                return false;
            }

            var replaceFinalTick = raw.FinishedByFlags && raw.Tick == _lastTick &&
                                   _current is not null && raw.Sequence > _current.Sequence;
            if (raw.Tick == _lastTick && !replaceFinalTick)
            {
                _duplicateTickCount++;
                return false;
            }

            if (raw.Tick < _lastTick)
            {
                _outOfOrderTickCount++;
                return false;
            }

            if (_lastTick < 0 && raw.Tick > 1)
            {
                _missingTickCount += raw.Tick - 1;
            }
            else if (_lastTick >= 0 && raw.Tick > _lastTick + 1)
            {
                _missingTickCount += raw.Tick - _lastTick - 1;
            }

            var players = new PlayerTickData[raw.PlayerCount];
            Array.Copy(raw.Players, players, players.Length);
            var momentum = new MomentumTickData[raw.MomentumCount];
            Array.Copy(raw.Momentum, momentum, momentum.Length);
            var rollingMomentum = new MomentumTickData[raw.RollingMomentumCount];
            Array.Copy(raw.RollingMomentum, rollingMomentum, rollingMomentum.Length);
            var momentumEvents = new NativeMomentumEventData[raw.MomentumEventCount];
            Array.Copy(raw.MomentumEvents, momentumEvents, momentumEvents.Length);
            var momentumEventUpdates = _momentumEventReconciler.Apply(raw.Tick, momentumEvents);
            _momentumNativeTailChanges = Math.Max(_momentumNativeTailChanges, raw.MomentumNativeTailChanges);
            _momentumMaxBackfillDepth = Math.Max(_momentumMaxBackfillDepth, raw.MomentumMaxBackfillDepth);

            var frame = new RealtimeTickFrame(
                Sequence: raw.Sequence,
                MatchId: _matchId,
                Tick: raw.Tick,
                DisplayTick: raw.DisplayTick,
                Period: 0,
                CapturedUnixMilliseconds: DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
                PossessionTeam: raw.PossessionTeam,
                BallHolderPlayerId: raw.BallHolderPlayerId == 0 ? null : raw.BallHolderPlayerId,
                BallXCentimeters: raw.BallXCentimeters,
                BallYCentimeters: raw.BallYCentimeters,
                BallZCentimeters: raw.BallZCentimeters,
                HalfPitchWidth: raw.HalfPitchWidth,
                HalfPitchLength: raw.HalfPitchLength,
                MomentumEvents: momentumEvents,
                Momentum: momentum,
                RollingMomentum: rollingMomentum,
                Home: raw.Home,
                Away: raw.Away,
                Players: players,
                MomentumEventUpdates: momentumEventUpdates)
            {
                BallPositionValid = raw.BallPositionValid,
                MatchPeriod = raw.MatchPeriod,
                ExecutedStage = raw.ExecutedStage ?? (replaceFinalTick ? _current?.ExecutedStage : null),
                RatingResearch = raw.RatingResearch,
                Tactics = raw.Tactics,
                LegacyFormation = raw.LegacyFormation,
            };

            if (replaceFinalTick)
            {
                // These are deltas already consumed from native sources. Retain
                // the earlier observation when replacing this tick's snapshot.
                frame = frame with
                {
                    Momentum = _current!.Momentum.Concat(frame.Momentum)
                        .GroupBy(value => value.TimeTicks).Select(group => group.Last()).ToArray(),
                    RollingMomentum = _current.RollingMomentum.Concat(frame.RollingMomentum)
                        .GroupBy(value => value.TimeTicks).Select(group => group.Last()).ToArray(),
                    MomentumEvents = _current.MomentumEvents.Concat(frame.MomentumEvents)
                        .GroupBy(value => value.SequenceIndex).Select(group => group.Last()).ToArray(),
                    MomentumEventUpdates = (_current.MomentumEventUpdates ?? Array.Empty<MomentumEventUpdate>())
                        .Concat(frame.MomentumEventUpdates ?? Array.Empty<MomentumEventUpdate>()).ToArray()
                };
            }
            else
            {
                _frameCount++;
            }
            _lastTick = frame.Tick;
            _current = frame;
            _status = "live";

            if (_metadata is null)
            {
                _metadata = new RealtimeMatchMetadata(
                    _matchId,
                    _startedUnixMilliseconds,
                    frame.Tick,
                    new RealtimeTeamMetadata(null, null, "Home", null, null, null, null),
                    new RealtimeTeamMetadata(null, null, "Away", null, null, null, null),
                    players.Select(player => new RealtimePlayerMetadata(
                        player.Slot,
                        player.PlayerId,
                        player.PlayerId is > 0 and <= uint.MaxValue ? (uint)player.PlayerId : null,
                        player.Team,
                        null,
                        null,
                        null,
                        null,
                        null,
                        $"Player {player.PlayerId}",
                        null,
                        null,
                        null,
                        null,
                        null)).ToArray(),
                    HalfPitchWidth: ValidPitchHalf(frame.HalfPitchWidth),
                    HalfPitchLength: ValidPitchHalf(frame.HalfPitchLength));
                _archives.WriteMetadata(_metadata);
            }
            else
            {
                var withPitch = MergePitchDimensions(_metadata, frame);
                if (withPitch != _metadata)
                {
                    _metadata = withPitch;
                    _archives.WriteMetadata(_metadata);
                }
            }

            if (raw.FinishedByFlags && !_pomRecorded)
            {
                _pomRecorded = true;
                _metadata = _metadata with { CapturedTick = frame.Tick, PomUid = raw.PomUid };
                _archives.WriteMetadata(_metadata);
            }

            AppendArchiveFrame(frame);
            Reads?.Commit(frame, _metadata, replaceFinalTick, momentumEventUpdates, raw.CapturedTimestamp,
                _frameCount, _missingTickCount, _pomRecorded);

            return true;
        }
    }

    // Since 2.14 venue metadata may arrive after chunks have already been written.
    private void AppendArchiveFrame(RealtimeTickFrame frame) => _archives.Append(frame);

    public void SetMetadata(
        RealtimeTeamMetadata home,
        RealtimeTeamMetadata away,
        IReadOnlyList<RealtimePlayerMetadata> players,
        string? matchDate,
        RealtimeCompetitionMetadata? competition,
        string? stageName = null,
        string? roundName = null,
        string? legName = null,
        IReadOnlyDictionary<uint, int>? newScoutingIndices = null,
        string? sourceMatchId = null)
    {
        lock (_gate)
        {
            if (_matchId is null || _status != "live" || (sourceMatchId is not null && sourceMatchId != _matchId))
            {
                return;
            }

            _lastMetadataRefreshTimestamp = Environment.TickCount64;
            var incoming = AddAssetPaths(new RealtimeMatchMetadata(
                _matchId,
                _startedUnixMilliseconds,
                _lastTick,
                home,
                away,
                players.ToArray(),
                matchDate,
                ValidPitchHalf(_current?.HalfPitchWidth),
                ValidPitchHalf(_current?.HalfPitchLength),
                competition, StageName: stageName, RoundName: roundName, LegName: legName));
            var candidate = _metadata is null ? incoming : MergeMetadata(_metadata, incoming);
            if (_liveScouting is { } scouting)
                candidate = ArchivePlayerScouting.Apply(candidate, scouting.Players);
            if (_metadata is null || !MetadataContentEquals(_metadata, candidate))
            {
                _metadata = candidate;
                _hasCompleteMetadata = IsMetadataComplete(candidate);
                Reads?.Metadata(candidate);
                _archives.WriteMetadata(candidate);
            }

            if (Reads is not null && _archives.CanCaptureScouting && newScoutingIndices is { Count: > 0 })
                QueueLiveScouting(_liveScouting ??= new(), newScoutingIndices);
        }
    }

    public void MarkEnded(nint sourceMatchAddress, IReadOnlyDictionary<uint, int>? scoutingPersonIndices = null,
        Action<string>? onArchiveCompleted = null)
    {
        lock (_gate)
        {
            if (_status == "live" && sourceMatchAddress == _sourceMatchAddress)
            {
                // Include any completed lookups before sealing the archive.
                RefreshAssetPaths();
                _status = "ended";
                Reads?.Finish(_status);
                if (_matchId is not null)
                {
                    var performance = PluginLogger.IsDebugEnabled ? AppendPerformance : null;
                    _archives.Complete(_matchId, FinishScouting(scoutingPersonIndices), path =>
                    {
                        if (performance is not null) _archives.SaveLiveTimelinePerformance(path, performance);
                        onArchiveCompleted?.Invoke(path);
                    });
                }
            }
        }
    }

    private void QueueLiveScouting(LiveScouting scouting, IReadOnlyDictionary<uint, int> personIndices)
    {
        var newPlayers = new Dictionary<uint, int>();
        foreach (var (uid, index) in personIndices)
            if (scouting.Requested.Add(uid)) newPlayers.Add(uid, index);
        if (newPlayers.Count == 0) return;

        scouting.Pending++;
        if (_archives.TryQueueScouting(newPlayers, Receive, prioritize: true)) return;
        scouting.Pending--;
        scouting.Requested.ExceptWith(newPlayers.Keys);

        void Receive(ScoutingPlayers? players)
        {
            Action<ScoutingPlayers?>? archiveReady = null;
            lock (_gate)
            {
                if (players is not null)
                {
                    foreach (var (uid, data) in players)
                        if (data.HasData) scouting.Players.Add(uid, data);

                    if (ReferenceEquals(_liveScouting, scouting) && _status != "interrupted" && _metadata is { } metadata)
                    {
                        var updated = ArchivePlayerScouting.Apply(metadata, scouting.Players);
                        if (!ReferenceEquals(updated, metadata))
                        {
                            _metadata = updated;
                            Reads?.Metadata(updated);
                        }
                    }
                }
                if (--scouting.Pending == 0)
                {
                    archiveReady = scouting.ArchiveReady;
                    scouting.ArchiveReady = null;
                }
            }
            archiveReady?.Invoke(scouting.Players);
        }
    }

    private Action<Action<ScoutingPlayers?>>? FinishScouting(IReadOnlyDictionary<uint, int>? personIndices)
    {
        if (_liveScouting is { } scouting)
        {
            if (personIndices is { Count: > 0 }) QueueLiveScouting(scouting, personIndices);
            return archiveReady =>
            {
                if (scouting.Pending == 0) archiveReady(scouting.Players);
                else scouting.ArchiveReady = archiveReady;
            };
        }
        if (!_archives.CanCaptureScouting || personIndices is not { Count: > 0 }) return null;
        return archiveReady =>
        {
            if (!_archives.TryQueueScouting(personIndices, archiveReady, prioritize: false)) archiveReady(null);
        };
    }

    private sealed class LiveScouting
    {
        public readonly HashSet<uint> Requested = new();
        public readonly ScoutingPlayers Players = new();
        public int Pending;
        public Action<ScoutingPlayers?>? ArchiveReady;
    }

    public void MarkInterrupted(nint sourceMatchAddress)
    {
        lock (_gate)
        {
            if (_status != "live" || sourceMatchAddress != _sourceMatchAddress) return;
            RefreshAssetPaths();
            if (_matchId is not null) _archives.CloseIncomplete(_matchId);
            _sourceMatchAddress = default;
            _status = "interrupted";
            Reads?.Finish(_status);
        }
    }

    public RealtimeTimelineStatus GetStatus()
    {
        lock (_gate)
        {
            return new RealtimeTimelineStatus(
                _status,
                _matchId,
                _sourceMatchAddress == default ? null : $"0x{unchecked((ulong)(long)_sourceMatchAddress):X}",
                _frameCount,
                _lastTick,
                _current?.Period,
                _missingTickCount,
                _duplicateTickCount,
                _outOfOrderTickCount,
                _momentumNativeTailChanges,
                _momentumEventReconciler.RelocationCount,
                _momentumEventReconciler.SemanticRevisionCount,
                _momentumEventReconciler.SequenceCollisionCount,
                _momentumMaxBackfillDepth,
                _momentumEventReconciler.LatestUpdateSequence);
        }
    }

    public RealtimeTickFrame? GetCurrent()
    {
        lock (_gate)
        {
            return _current;
        }
    }

    public RealtimeMatchMetadata? GetMetadata()
    {
        lock (_gate)
        {
            return _metadata;
        }
    }

    private void ResetLocked()
    {
        _appendTicks = _appendCalls = _appendMaxTicks = 0;
        _frameCount = 0;
        _lastTick = -1;
        _missingTickCount = 0;
        _duplicateTickCount = 0;
        _outOfOrderTickCount = 0;
        _momentumNativeTailChanges = 0;
        _momentumMaxBackfillDepth = 0;
        _momentumEventReconciler.Reset();
        _sourceMatchAddress = default;
        _matchId = null;
        _current = null;
        _metadata = null;
        _liveScouting = null;
        _hasCompleteMetadata = false;
        _pomRecorded = false;
        _lastMetadataRefreshTimestamp = 0;
    }

    private static RealtimeMatchMetadata MergeMetadata(
        RealtimeMatchMetadata current,
        RealtimeMatchMetadata incoming)
    {
        var players = current.Players.ToDictionary(player => player.Slot);
        foreach (var player in incoming.Players)
        {
            if (!players.TryGetValue(player.Slot, out var existing))
            {
                players[player.Slot] = player;
                continue;
            }

            players[player.Slot] = existing with
            {
                PlayerId = player.PlayerId > 0 ? player.PlayerId : existing.PlayerId,
                Uid = player.Uid ?? existing.Uid,
                Team = player.Team,
                ShirtNumber = player.ShirtNumber ?? existing.ShirtNumber,
                SquadNumber = player.SquadNumber ?? existing.SquadNumber,
                ShirtName = player.ShirtName ?? existing.ShirtName,
                Position = player.Position ?? existing.Position,
                PositionFamiliarities = player.PositionFamiliarities ?? existing.PositionFamiliarities,
                FirstName = player.FirstName ?? existing.FirstName,
                SecondName = player.SecondName ?? existing.SecondName,
                CommonName = player.CommonName ?? existing.CommonName,
                DisplayName = player.DisplayName.StartsWith("Player ", StringComparison.Ordinal)
                    ? existing.DisplayName
                    : player.DisplayName,
                PortraitPath = player.PortraitPath ?? existing.PortraitPath,
                Profile = MergeProfile(existing.Profile, player.Profile),
                Attributes = MergeAttributes(existing.Attributes, player.Attributes),
                AttributeRanges = player.Uid is null || player.Uid == existing.Uid ? existing.AttributeRanges : null,
                TransferValueText = player.Uid is null || player.Uid == existing.Uid ? existing.TransferValueText : null,
                WeeklyWageText = player.Uid is null || player.Uid == existing.Uid ? existing.WeeklyWageText : null,
                InPossession = player.InPossession ?? existing.InPossession,
                OutOfPossession = player.OutOfPossession ?? existing.OutOfPossession
            };
        }

        return new RealtimeMatchMetadata(
            incoming.MatchId,
            incoming.StartedUnixMilliseconds,
            incoming.CapturedTick,
            MergeTeamMetadata(current.Home, incoming.Home, "Home"),
            MergeTeamMetadata(current.Away, incoming.Away, "Away"),
            players.Values.OrderBy(player => player.Slot).ToArray(),
            incoming.MatchDate ?? current.MatchDate,
            current.HalfPitchWidth ?? incoming.HalfPitchWidth,
            current.HalfPitchLength ?? incoming.HalfPitchLength,
            MergeCompetitionMetadata(current.Competition, incoming.Competition),
            current.PomUid,
            incoming.StageName ?? current.StageName,
            incoming.RoundName ?? current.RoundName,
            incoming.LegName ?? current.LegName);
    }

    private static RealtimeCompetitionMetadata? MergeCompetitionMetadata(
        RealtimeCompetitionMetadata? current,
        RealtimeCompetitionMetadata? incoming)
    {
        if (!incoming.HasValue) return current;
        if (!current.HasValue) return incoming;
        return new RealtimeCompetitionMetadata(
            incoming.Value.Uid ?? current.Value.Uid,
            !string.IsNullOrWhiteSpace(incoming.Value.Name) ? incoming.Value.Name : current.Value.Name,
            incoming.Value.LogoPath ?? current.Value.LogoPath,
            incoming.Value.PrimaryColour ?? current.Value.PrimaryColour,
            incoming.Value.SecondaryColour ?? current.Value.SecondaryColour,
            incoming.Value.TertiaryColour ?? current.Value.TertiaryColour);
    }

    private static RealtimeTeamMetadata MergeTeamMetadata(
        RealtimeTeamMetadata current,
        RealtimeTeamMetadata incoming,
        string fallbackName)
    {
        return new RealtimeTeamMetadata(
            incoming.Uid ?? current.Uid,
            incoming.ClubUid ?? current.ClubUid,
            !string.IsNullOrWhiteSpace(incoming.Name) && incoming.Name != fallbackName
                ? incoming.Name
                : current.Name,
            incoming.BackgroundColour ?? current.BackgroundColour,
            incoming.ForegroundColour ?? current.ForegroundColour,
            incoming.OutlineColour ?? current.OutlineColour,
            incoming.LogoPath ?? current.LogoPath,
            incoming.Manager ?? current.Manager,
            incoming.IconForegroundColor ?? current.IconForegroundColor,
            incoming.IconBackgroundColor ?? current.IconBackgroundColor,
            incoming.ShirtBackgroundColor ?? current.ShirtBackgroundColor,
            incoming.ShirtForegroundColor ?? current.ShirtForegroundColor,
            incoming.ShirtOutlineColor ?? current.ShirtOutlineColor,
            incoming.GoalkeeperShirtBackgroundColor ?? current.GoalkeeperShirtBackgroundColor,
            incoming.GoalkeeperShirtForegroundColor ?? current.GoalkeeperShirtForegroundColor,
            incoming.GoalkeeperShirtOutlineColor ?? current.GoalkeeperShirtOutlineColor,
            incoming.ShirtStyle ?? current.ShirtStyle,
            incoming.ShirtBackType ?? current.ShirtBackType,
            incoming.GoalkeeperShirtStyle ?? current.GoalkeeperShirtStyle,
            incoming.GoalkeeperShirtBackType ?? current.GoalkeeperShirtBackType,
            incoming.ShirtNumberColor ?? current.ShirtNumberColor,
            incoming.ShirtNumberOutlineColor ?? current.ShirtNumberOutlineColor,
            incoming.GoalkeeperShirtNumberColor ?? current.GoalkeeperShirtNumberColor,
            incoming.GoalkeeperShirtNumberOutlineColor ?? current.GoalkeeperShirtNumberOutlineColor);
    }

    private static bool IsMetadataComplete(RealtimeMatchMetadata metadata)
    {
        return metadata.Home.Uid.HasValue &&
               metadata.Away.Uid.HasValue &&
               metadata.Home.BackgroundColour.HasValue &&
               metadata.Away.BackgroundColour.HasValue &&
               metadata.Home.Name != "Home" &&
               metadata.Away.Name != "Away" &&
               metadata.Players.Count > 0 &&
               metadata.Players.All(player =>
                   player.Uid.HasValue &&
                   player.ShirtNumber.HasValue &&
                   !string.IsNullOrWhiteSpace(player.ShirtName) &&
                   player.Profile is
                   {
                       DateOfBirth: not null,
                       NationUid: not null,
                       BodyType: not null,
                       GuideValueGbp: not null,
                       InternationalApps: not null,
                       InternationalGoals: not null,
                       YouthApps: not null,
                       YouthGoals: not null,
                       SeasonStats: not null
                   } &&
                   player.Attributes is not null &&
                   !player.DisplayName.StartsWith("Player ", StringComparison.Ordinal));
    }

    // Resolution is queued when metadata arrives on the native hook. The Unity pump
    // fills paths later and persists a metadata update, even while the match is paused.
    public void RefreshAssetPaths()
    {
        lock (_gate)
        {
            if (_metadata is null || _status != "live") return;
            var candidate = AddAssetPaths(_metadata);
            if (MetadataContentEquals(_metadata, candidate)) return;
            _metadata = candidate;
            Reads?.Metadata(candidate);
            _archives.WriteMetadata(candidate);
        }
    }

    private RealtimeMatchMetadata AddAssetPaths(RealtimeMatchMetadata metadata)
    {
        if (!_retainFrames) return metadata;
        var players = metadata.Players.Select(player => player with
        {
            PortraitPath = ResolveAssetPath("person", player.Uid, "portrait") ?? player.PortraitPath
        }).ToArray();
        return metadata with
        {
            Home = AddTeamAssetPath(metadata.Home),
            Away = AddTeamAssetPath(metadata.Away),
            Players = players,
            Competition = metadata.Competition is { } competition
                ? competition with
                {
                    LogoPath = ResolveAssetPath("comp", competition.Uid, "logo") ?? competition.LogoPath
                }
                : null
        };
    }

    private RealtimeTeamMetadata AddTeamAssetPath(RealtimeTeamMetadata team) => team with
    {
        LogoPath = ResolveAssetPath("club", team.ClubUid, "logo") ?? team.LogoPath
    };

    private string? ResolveAssetPath(string entityType, uint? uid, string imageType) =>
        uid.HasValue && _graphicsAssets.TryResolve(entityType, uid.Value, imageType, out var path) ? path : null;

    private static PlayerProfile? MergeProfile(PlayerProfile? current, PlayerProfile? incoming)
    {
        if (incoming is null) return current;
        if (current is null) return incoming;
        return new PlayerProfile(
            incoming.WeeklyWage ?? current.WeeklyWage,
            incoming.HeightCm ?? current.HeightCm,
            incoming.Condition ?? current.Condition,
            incoming.Morale ?? current.Morale,
            incoming.CurrentAbility ?? current.CurrentAbility,
            incoming.PotentialAbility ?? current.PotentialAbility,
            incoming.CurrentReputation ?? current.CurrentReputation,
            incoming.DateOfBirth ?? current.DateOfBirth,
            incoming.NationUid ?? current.NationUid,
            incoming.BodyType ?? current.BodyType,
            incoming.GuideValueGbp ?? current.GuideValueGbp,
            incoming.InternationalApps ?? current.InternationalApps,
            incoming.InternationalGoals ?? current.InternationalGoals,
            incoming.YouthApps ?? current.YouthApps,
            incoming.YouthGoals ?? current.YouthGoals,
            incoming.MatchSharpness ?? current.MatchSharpness,
            current.SeasonStats ?? incoming.SeasonStats);
    }

    private static PlayerAttributes? MergeAttributes(PlayerAttributes? current, PlayerAttributes? incoming)
    {
        if (incoming is null) return current;
        if (current is null) return incoming;
        return new PlayerAttributes(
            MergeAttributeGroup(current.Technical, incoming.Technical),
            MergeAttributeGroup(current.Mental, incoming.Mental),
            MergeAttributeGroup(current.Physical, incoming.Physical),
            MergeAttributeGroup(current.Goalkeeping, incoming.Goalkeeping),
            incoming.Traits ?? current.Traits);
    }

    private static IReadOnlyDictionary<string, int> MergeAttributeGroup(
        IReadOnlyDictionary<string, int> current,
        IReadOnlyDictionary<string, int> incoming)
    {
        var result = new Dictionary<string, int>(current);
        foreach (var entry in incoming)
        {
            if (entry.Value > 0 || !result.ContainsKey(entry.Key)) result[entry.Key] = entry.Value;
        }
        return result;
    }

    private static bool MetadataContentEquals(RealtimeMatchMetadata left, RealtimeMatchMetadata right)
    {
        if (left.MatchDate != right.MatchDate ||
            left.StageName != right.StageName ||
            left.RoundName != right.RoundName ||
            left.LegName != right.LegName ||
            left.HalfPitchWidth != right.HalfPitchWidth ||
            left.HalfPitchLength != right.HalfPitchLength ||
            left.Competition != right.Competition ||
            left.PomUid != right.PomUid ||
            left.Home != right.Home || left.Away != right.Away || left.Players.Count != right.Players.Count)
        {
            return false;
        }

        for (var index = 0; index < left.Players.Count; index++)
        {
            var a = left.Players[index];
            var b = right.Players[index];
            if (a with { Attributes = null, PositionFamiliarities = null } !=
                    b with { Attributes = null, PositionFamiliarities = null } ||
                !PositionFamiliaritiesEqual(a.PositionFamiliarities, b.PositionFamiliarities) ||
                !AttributesEqual(a.Attributes, b.Attributes))
            {
                return false;
            }
        }

        return true;
    }

    private static RealtimeMatchMetadata MergePitchDimensions(
        RealtimeMatchMetadata metadata,
        RealtimeTickFrame frame)
    {
        if (metadata.HalfPitchWidth.HasValue && metadata.HalfPitchLength.HasValue) return metadata;
        var halfWidth = ValidPitchHalf(frame.HalfPitchWidth);
        var halfLength = ValidPitchHalf(frame.HalfPitchLength);
        return halfWidth.HasValue && halfLength.HasValue &&
               (metadata.HalfPitchWidth != halfWidth || metadata.HalfPitchLength != halfLength)
            ? metadata with
            {
                CapturedTick = frame.Tick,
                HalfPitchWidth = halfWidth,
                HalfPitchLength = halfLength
            }
            : metadata;
    }

    private static float? ValidPitchHalf(float? value) =>
        value is > 0 && float.IsFinite(value.Value) ? value : null;

    private static bool PositionFamiliaritiesEqual(
        IReadOnlyDictionary<string, int>? left,
        IReadOnlyDictionary<string, int>? right) =>
        ReferenceEquals(left, right) ||
        left is not null && right is not null && AttributeGroupEqual(left, right);

    internal static bool AttributesEqual(PlayerAttributes? left, PlayerAttributes? right) =>
        ReferenceEquals(left, right) ||
        left is not null && right is not null &&
        left.Traits == right.Traits &&
        AttributeGroupEqual(left.Technical, right.Technical) &&
        AttributeGroupEqual(left.Mental, right.Mental) &&
        AttributeGroupEqual(left.Physical, right.Physical) &&
        AttributeGroupEqual(left.Goalkeeping, right.Goalkeeping);

    private static bool AttributeGroupEqual(
        IReadOnlyDictionary<string, int> left,
        IReadOnlyDictionary<string, int> right) =>
        left.Count == right.Count && left.All(entry => right.TryGetValue(entry.Key, out var value) && value == entry.Value);
}

internal sealed record RealtimeTimelineStatus(
    string Status,
    string? MatchId,
    string? MatchAddress,
    int FrameCount,
    int LastTick,
    int? Period,
    long MissingTickCount,
    long DuplicateTickCount,
    long OutOfOrderTickCount,
    long MomentumNativeTailChanges,
    long MomentumRelocations,
    long MomentumSemanticRevisions,
    long MomentumSequenceCollisions,
    int MomentumMaxBackfillDepth,
    long MomentumLatestUpdateSequence);
