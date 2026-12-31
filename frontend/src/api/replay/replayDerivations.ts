import { XtHistory } from "@/api/xt/expectedThreat"
import { PackingHistory, PackingTracker, type PackingChange } from "@/api/packing/packing"
import { buildPossessions, reliablePlayerId } from "@/api/possession/buildPossessions"
import { PossessionHistory } from "@/api/possession/possessionHistory"
import { periodMode } from "@/api/possession/possessionRules"
import type { PeriodBoundary, PitchLineup, PossessionSnapshot } from "@/api/possession/possessionTypes"
import { eventHomeAttackDirection, MatchPeriodTimeline, playingPeriod } from "@/api/matchPeriod"
import { initialMomentumPeriods, updateMomentumPeriods } from "@/api/replay/momentumPeriods"
import { HeatmapDerivations, type HeatmapDerivationsState } from "@/api/heatmap"
import {
  attachAuxiliaryEventAnnotations,
  isShotEvent,
  isShotAnnotation,
  nativeMomentumEventAnnotations,
  nativeMomentumEventMetric,
  nativeMomentumEventMetricIds,
} from "@/api/momentumEventSemantics"
import {
  sameMomentumPoint,
  streamRevision,
} from "@/api/replay/replayPreprocessor"
import { MomentumEventReconciler } from "@/api/momentumEventReconciler"
import { PressureStatsTracker } from "@/components/tactical/shared/core/pressureStats"
import type {
  HistoricalDerivationSnapshot,
  ReplayStreamRevision,
  StreamRevision,
} from "@/api/replay/replayTypes"
import type {
  RealtimeFrame,
  RealtimeMatchMetadata,
  RealtimeMomentumEvent,
  RealtimeMomentumEventUpdate,
  RealtimeMomentumPoint,
} from "@/api/realtimeMatch"
import type {
  MatchEvent,
  MatchMomentumPoint,
  MomentumPeriod,
  TacticalEventPoint,
  TeamSide,
  XgShotConfidence,
  XgShotPoint,
  XgTimelinePoint,
} from "@/types/match"

type PendingShotCandidate = {
  sequenceIndex: number
  firstSeenFrameTick: number
  lastSeenFrameTick: number
}

type PlayerXgDelta = {
  playerId: number
  shotDelta: number
  xgDelta: number
}

type PendingXgChange = {
  team: TeamSide
  frameTick: number
  displayTick: number
  teamShotDelta: number
  teamXgDelta: number
  players: PlayerXgDelta[]
}

const XG_EPSILON = 1e-5
const SHOT_MATCH_WINDOW_TICKS = 96

export type HistoricalDerivationsState = {
  periodTimeline: ReturnType<MatchPeriodTimeline["exportState"]>
  xt: ReturnType<XtHistory["exportState"]>
  packing: PackingChange[]
  tracker?: ReturnType<PackingTracker["exportState"]>
  lineups: readonly PitchLineup[]
  possessionPeriods: readonly PeriodBoundary[]
  missingSequences: boolean
  previous?: RealtimeFrame
  momentumPeriods: readonly MomentumPeriod[]
  xg: XgTimelinePoint[]
  events: MatchEvent[]
  tactical: Array<[number, TacticalEventPoint]>
  xgShots: Array<[number, XgShotPoint]>
  pendingShotCandidates: Array<[number, PendingShotCandidate]>
  pendingXgChanges: PendingXgChange[]
  momentum: Array<[number, MatchMomentumPoint]>
  rollingMomentum: Array<[number, MatchMomentumPoint]>
  nativeEvents: Array<
    [number, { event: RealtimeMomentumEvent; revision: number }]
  >
  momentumStream: RealtimeMomentumPoint[]
  rollingStream: RealtimeMomentumPoint[]
  heatmaps: HeatmapDerivationsState
  pressure: ReturnType<PressureStatsTracker["exportState"]>
}

/** Shared incremental history engine used by both live capture and replay. */
export class HistoricalDerivations {
  private periodTimeline = new MatchPeriodTimeline()
  private xt = new XtHistory()
  private packing = new PackingHistory()
  private tracker?: PackingTracker
  private lineups: PitchLineup[] = []
  private possessionPeriods: PeriodBoundary[] = []
  private missingSequences = false
  private possessionDirty = true
  private possessionHistory?: PossessionHistory
  private possessionOutput?: PossessionSnapshot
  private fullTimeTick?: number
  private previous?: RealtimeFrame
  private momentumPeriods = initialMomentumPeriods
  private xg: XgTimelinePoint[] = [{ minute: 0, home: 0, away: 0 }]
  private events: MatchEvent[] = []
  private tactical = new Map<number, TacticalEventPoint>()
  private xgShots = new Map<number, XgShotPoint>()
  private pendingShotCandidates = new Map<number, PendingShotCandidate>()
  private pendingXgChanges: PendingXgChange[] = []
  private momentum = new Map<number, MatchMomentumPoint>()
  private rollingMomentum = new Map<number, MatchMomentumPoint>()
  private nativeEvents = new Map<
    number,
    { event: RealtimeMomentumEvent; revision: number }
  >()
  private legacyEventReconciler = new MomentumEventReconciler()
  private momentumStream: RealtimeMomentumPoint[] = []
  private rollingStream: RealtimeMomentumPoint[] = []
  private heatmaps = new HeatmapDerivations()
  private pressure = new PressureStatsTracker()
  private tacticalOutput: TacticalEventPoint[] = []
  private xgShotOutput: XgShotPoint[] = []
  private momentumOutput: MatchMomentumPoint[] = []
  private rollingOutput: MatchMomentumPoint[] = []
  private xgOutput: XgTimelinePoint[] = this.xg.slice()
  private eventsOutput: MatchEvent[] = []
  private tacticalDirty = true
  private xgShotsDirty = true
  private momentumDirty = true
  private rollingDirty = true
  private xgDirty = true
  private eventsDirty = true
  private momentumNextChangeTick = Number.NEGATIVE_INFINITY

  reset() {
    this.periodTimeline = new MatchPeriodTimeline()
    this.xt = new XtHistory()
    this.packing = new PackingHistory()
    this.tracker = undefined
    this.lineups = []
    this.possessionPeriods = []
    this.missingSequences = false
    this.previous = undefined
    this.momentumPeriods = initialMomentumPeriods
    this.xg = [{ minute: 0, home: 0, away: 0 }]
    this.events = []
    this.tactical.clear()
    this.xgShots.clear()
    this.pendingShotCandidates.clear()
    this.pendingXgChanges = []
    this.momentum.clear()
    this.rollingMomentum.clear()
    this.nativeEvents.clear()
    this.legacyEventReconciler = new MomentumEventReconciler()
    this.momentumStream = []
    this.rollingStream = []
    this.heatmaps.reset()
    this.pressure = new PressureStatsTracker()
    this.markAllDirty()
  }

  append(frames: readonly RealtimeFrame[]) {
    this.appendRange(frames, 0, frames.length - 1)
  }

  appendRange(
    frames: readonly RealtimeFrame[],
    fromInclusive: number,
    toInclusive: number
  ) {
    const start = Math.max(0, fromInclusive)
    const end = Math.min(frames.length - 1, toInclusive)
    for (let index = start; index <= end; index += 1) {
      this.appendFrame(frames[index])
    }
  }

  appendFrame(frame: RealtimeFrame, revision?: ReplayStreamRevision, metadata?: RealtimeMatchMetadata | null) {
    if (this.previous && this.previous.matchId !== frame.matchId) this.reset()
    // Keep only lineup changes, not a full player history for each tick.
    const previousPlayers = this.previous?.players
    if (!previousPlayers || previousPlayers.length !== frame.players.length ||
      frame.players.some((p, index) => {
        const old = previousPlayers[index]
        return p.isOnPitch !== old.isOnPitch || p.playerId !== old.playerId || p.team !== old.team
      })) {
      const home = new Set<number>()
      const away = new Set<number>()
      for (const player of frame.players) {
        if (player.isOnPitch && reliablePlayerId(player.playerId))
          (player.team === "home" ? home : away).add(player.playerId)
      }
      this.lineups.push({ tick: frame.tick, home: [...home], away: [...away] })
      this.possessionDirty = true
    }
    const last = this.possessionPeriods.at(-1)
    const period = playingPeriod(frame, last?.period)
    const mode = periodMode(frame.matchPeriod, last?.mode)
    if (last?.period !== period || last.mode !== mode) {
      this.possessionPeriods.push({ tick: frame.tick, period, mode })
      this.possessionHistory?.invalidateFrom(frame.tick)
      this.possessionDirty = true
    }
    if (frame.missingMomentumSequences && !this.missingSequences) {
      this.missingSequences = true
      this.possessionDirty = true
    }
    const streams = revision ?? {
      momentumEvents: {
        commonLength: 0,
        tail:
          frame.momentumEventUpdates ??
          this.legacyEventReconciler.apply(frame.momentumEvents),
      },
      momentum: streamRevision(
        this.momentumStream,
        frame.momentum,
        sameMomentumPoint
      ),
      rollingMomentum: streamRevision(
        this.rollingStream,
        frame.rollingMomentum,
        sameMomentumPoint
      ),
    }

    this.periodTimeline.append(frame)
    if (frame.firstHalfAttackDirection === undefined)
      this.periodTimeline.observeFirstEvent(streams.momentumEvents.tail, frame.tick)
    else this.periodTimeline.firstHalfAttackDirection = frame.firstHalfAttackDirection
    const oriented = frame.firstHalfAttackDirection === undefined
      ? { ...frame, firstHalfAttackDirection: this.periodTimeline.firstHalfAttackDirection }
      : frame

    // Replays use precomputed deltas. Live capture sees only immutable, sealed frames.
    const changes = revision?.packing ?? (this.tracker ??= this.createTracker()).append(
      oriented, streams.momentumEvents.tail, metadata
    )
    this.packing.apply(changes)
    if (revision?.hasCarryControl || this.tracker?.activeRun) this.xt.observeControl()
    for (const { id, event } of revision?.carryRevisions ?? []) this.xt.reviseCarry(id, event)
    this.momentumPeriods = updateMomentumPeriods(
      this.momentumPeriods, frame, this.previous?.displayTick, streams.momentum.tail
    )
    this.appendXg(frame)
    this.applyMomentumRevision(streams.momentum, false)
    this.applyMomentumRevision(streams.rollingMomentum, true)
    this.pressure.appendFrame(frame)
    if (streams.momentumEvents.tail.length)
      this.applyNativeRevision(frame, streams.momentumEvents)
    if (this.previous) {
      this.appendMatchEvents(this.previous, frame)
      this.appendXgChanges(this.previous, frame)
    }
    this.resolvePendingXg(frame.tick)
    this.expirePendingXg(frame.tick)
    this.heatmaps.appendFrame(oriented)
    this.previous = frame
  }

  private createTracker() {
    return new PackingTracker((id, event) => this.xt.reviseCarry(id, event))
  }

  finishPacking() {
    if (!this.tracker) return
    this.packing.apply(this.tracker.finish())
    this.tracker = undefined
  }

  snapshot(currentTick: number, isFullTime = false): HistoricalDerivationSnapshot {
    if (isFullTime) this.pressure.finish()
    const fullTimeTick = isFullTime ? currentTick : undefined
    if (!this.possessionOutput || this.possessionDirty || this.xgShotsDirty || fullTimeTick !== this.fullTimeTick) {
      const input = {
        matchId: this.previous?.matchId ?? "",
        lineups: this.lineups,
        periods: this.possessionPeriods,
        tactical: this.tactical,
        nativeEvents: this.nativeEvents,
        xgShots: this.xgShots,
        missingSequences: this.missingSequences,
        fullTimeTick,
      }
      if (input.missingSequences) {
        this.possessionHistory = undefined
        this.possessionOutput = buildPossessions(input)
      } else {
        this.possessionHistory ??= new PossessionHistory(this.nativeEvents)
        this.possessionOutput = this.possessionHistory.snapshot(input)
      }
      this.possessionDirty = false
      this.fullTimeTick = fullTimeTick
    }
    if (this.xgDirty) {
      this.xgOutput = this.xg.slice()
      this.xgDirty = false
    }
    if (this.eventsDirty) {
      this.eventsOutput = this.events.slice()
      this.eventsDirty = false
    }
    if (this.tacticalDirty) {
      this.tacticalOutput = [...this.tactical.values()].sort(
        (left, right) =>
          left.tick - right.tick ||
          (left.sequenceIndex ?? 0) - (right.sequenceIndex ?? 0)
      )
      this.tacticalDirty = false
    }
    if (this.xgShotsDirty) {
      this.xgShotOutput = [...this.xgShots.values()].sort(
        (left, right) =>
          left.tick - right.tick || left.eventIndex - right.eventIndex
      )
      this.xgShotsDirty = false
    }
    if (this.momentumDirty || currentTick >= this.momentumNextChangeTick) {
      const points = [...this.momentum.values()].sort(
        (left, right) => left.timeTicks - right.timeTicks
      )
      const cutoff = currentTick + 1_200
      this.momentumOutput = points.filter((point) => point.timeTicks <= cutoff)
      const nextFuturePoint = points.find((point) => point.timeTicks > cutoff)
      this.momentumNextChangeTick = nextFuturePoint
        ? nextFuturePoint.timeTicks - 1_200
        : Number.POSITIVE_INFINITY
      this.momentumDirty = false
    }
    if (this.rollingDirty) {
      this.rollingOutput = [...this.rollingMomentum.values()].sort(
        (left, right) => left.timeTicks - right.timeTicks
      )
      this.rollingDirty = false
    }
    return {
      firstHalfAttackDirection: this.periodTimeline.firstHalfAttackDirection,
      xt: this.xt.snapshot(),
      packing: this.packing.snapshot(),
      possessions: this.possessionOutput,
      momentumPeriods: this.momentumPeriods,
      xgTimeline: this.xgOutput,
      events: this.eventsOutput,
      tacticalEvents: this.tacticalOutput,
      xgShots: this.xgShotOutput,
      heatmaps: this.heatmaps.snapshot(),
      momentum: this.momentumOutput,
      rollingMomentum: this.rollingOutput,
      pressureStats: this.pressure.snapshot(),
    }
  }

  exportState(): HistoricalDerivationsState {
    return {
      periodTimeline: this.periodTimeline.exportState(),
      xt: this.xt.exportState(),
      packing: this.packing.exportState(),
      tracker: this.tracker?.exportState(),
      lineups: this.lineups.slice(),
      possessionPeriods: this.possessionPeriods.slice(),
      missingSequences: this.missingSequences,
      previous: this.previous,
      momentumPeriods: this.momentumPeriods,
      xg: this.xg.slice(),
      events: this.events.slice(),
      tactical: [...this.tactical],
      xgShots: [...this.xgShots],
      pendingShotCandidates: [...this.pendingShotCandidates].map(
        ([key, value]) => [key, { ...value }]
      ),
      pendingXgChanges: this.pendingXgChanges.map((change) => ({
        ...change,
        players: change.players.map((player) => ({ ...player })),
      })),
      momentum: [...this.momentum],
      rollingMomentum: [...this.rollingMomentum],
      nativeEvents: [...this.nativeEvents].map(([key, value]) => [
        key,
        { event: value.event, revision: value.revision },
      ]),
      momentumStream: this.momentumStream.slice(),
      rollingStream: this.rollingStream.slice(),
      heatmaps: this.heatmaps.exportState(),
      pressure: this.pressure.exportState(),
    }
  }

  restoreState(state: HistoricalDerivationsState) {
    this.periodTimeline.restoreState(state.periodTimeline)
    this.xt = new XtHistory(state.xt)
    this.packing = new PackingHistory()
    this.packing.apply(state.packing)
    this.tracker = state.tracker ? this.createTracker() : undefined
    if (state.tracker) this.tracker!.restoreState(state.tracker)
    this.lineups = state.lineups.slice()
    this.possessionPeriods = state.possessionPeriods.slice()
    this.missingSequences = state.missingSequences
    this.previous = state.previous
    this.momentumPeriods = state.momentumPeriods
    this.xg = state.xg.slice()
    this.events = state.events.slice()
    this.tactical = new Map(state.tactical)
    this.xgShots = new Map(state.xgShots)
    this.pendingShotCandidates = new Map(
      state.pendingShotCandidates.map(([key, value]) => [key, { ...value }])
    )
    this.pendingXgChanges = state.pendingXgChanges.map((change) => ({
      ...change,
      players: change.players.map((player) => ({ ...player })),
    }))
    this.momentum = new Map(state.momentum)
    this.rollingMomentum = new Map(state.rollingMomentum)
    this.nativeEvents = new Map(state.nativeEvents)
    this.legacyEventReconciler = new MomentumEventReconciler()
    if (state.previous && !state.previous.momentumEventUpdates)
      this.legacyEventReconciler.restore(this.nativeEvents)
    this.momentumStream = state.momentumStream.slice()
    this.rollingStream = state.rollingStream.slice()
    this.heatmaps.restoreState(state.heatmaps)
    this.pressure.restoreState(state.pressure)
    this.markAllDirty()
  }

  private markAllDirty() {
    this.possessionDirty = true
    this.possessionOutput = undefined
    this.possessionHistory = undefined
    this.tacticalDirty = true
    this.xgShotsDirty = true
    this.momentumDirty = true
    this.rollingDirty = true
    this.xgDirty = true
    this.eventsDirty = true
    this.momentumNextChangeTick = Number.NEGATIVE_INFINITY
  }

  private appendXg(frame: RealtimeFrame) {
    const point = {
      minute: frameMinute(frame),
      home: frame.home.xg,
      away: frame.away.xg,
    }
    const last = this.xg.at(-1)
    if (last?.minute === point.minute) {
      if (last.home === point.home && last.away === point.away) return
      this.xg[this.xg.length - 1] = point
    } else {
      this.xg.push(point)
    }
    this.xgDirty = true
  }

  private applyMomentumRevision(
    revision: StreamRevision<RealtimeMomentumPoint>,
    rolling: boolean
  ) {
    const stream = rolling ? this.rollingStream : this.momentumStream
    const output = rolling ? this.rollingMomentum : this.momentum
    // These arrays are bounded current buffers, not authoritative complete
    // histories. Items falling out of a native buffer remain part of the
    // accumulated match timeline.
    stream.length = revision.commonLength
    for (const point of revision.tail) {
      stream.push(point)
      if (!Number.isFinite(point.value) || !Number.isFinite(point.timeTicks))
        continue
      output.set(point.timeTicks, {
        ...point,
        minute: rolling ? point.timeTicks / 240 : (point.timeTicks + 1) / 240,
      })
    }
    if (revision.tail.length > 0) {
      if (rolling) this.rollingDirty = true
      else this.momentumDirty = true
    }
  }

  private applyNativeRevision(
    frame: RealtimeFrame,
    revision: StreamRevision<RealtimeMomentumEventUpdate>
  ) {
    // Only the final accepted version of a sequence may update the shot matcher.
    const accepted = new Map<number, RealtimeMomentumEventUpdate>()
    for (const update of revision.tail) {
      const existing = accepted.get(update.sequenceIndex) ?? this.nativeEvents.get(update.sequenceIndex)
      if (existing && update.revision <= existing.revision) continue
      accepted.set(update.sequenceIndex, update)
    }
    if (!accepted.size) return
    this.possessionDirty = true
    this.tacticalDirty = true
    let refreshAnnotations = false
    for (const { event, revision, sequenceIndex } of accepted.values()) {
      if (!Number.isSafeInteger(sequenceIndex) || sequenceIndex < 0 || sequenceIndex !== event.sequenceIndex)
        this.missingSequences = true
      const previousEvent = this.nativeEvents.get(sequenceIndex)?.event
      const oldType = previousEvent?.eventType
      if (oldType != null && isShotEvent(oldType) && !isShotEvent(event.eventType)) {
        this.pendingShotCandidates.delete(sequenceIndex)
        if (this.xgShots.delete(sequenceIndex)) this.xgShotsDirty = true
      }
      refreshAnnotations ||= isShotEvent(event.eventType) || isShotAnnotation(event.eventType)
        || (oldType != null && (isShotEvent(oldType) || isShotAnnotation(oldType)))
      this.nativeEvents.set(sequenceIndex, { event, revision })
      if (!this.missingSequences) this.possessionHistory?.upsert(event, previousEvent)
      const point = nativeMomentumEventToTacticalPoint(frame, event, this.periodTimeline)
      // The display defaults missing positions to midfield. Scoring needs a real start.
      const validStart = (point?.trajectoryStartX != null && point.trajectoryStartY != null)
        || (Number.isFinite(event.longitudinalPosition) && Number.isFinite(event.lateralPosition))
        || (event.completionTick > event.tick && (point?.trajectoryPoints?.length ?? 0) >= 2)
      if (!frame.missingMomentumSequences && event.sequenceIndex === sequenceIndex)
        this.xt.revise(sequenceIndex, validStart ? point : undefined)
      if (point) this.tactical.set(event.sequenceIndex, point)
      else this.tactical.delete(sequenceIndex)
      this.appendNativeCard(frame, event)

      if (isShotEvent(event.eventType) && !this.xgShots.has(sequenceIndex)) {
        const candidate = this.pendingShotCandidates.get(sequenceIndex)
        this.pendingShotCandidates.set(sequenceIndex, {
          sequenceIndex,
          firstSeenFrameTick: candidate?.firstSeenFrameTick ?? frame.tick,
          lastSeenFrameTick: frame.tick,
        })
      }
      this.pressure.reviseEvent(sequenceIndex, event, frame.tick, point)
    }
    if (refreshAnnotations) {
      this.refreshAuxiliaryAnnotations()
      this.refreshXgShotDetails()
    }
  }

  private appendNativeCard(frame: RealtimeFrame, event: RealtimeMomentumEvent) {
    if (event.eventType !== 20 && event.eventType !== 21) return
    const type = event.eventType === 20 ? "yellow_card" : "red_card"
    const id = `${frame.matchId}-native-${type}-${event.sequenceIndex}`
    const displayTick = this.periodTimeline.displayTick(event.tick)
    const card: MatchEvent = {
      id,
      type,
      minute: Math.floor(displayTick / 240),
      tick: event.tick,
      team: event.team,
      playerId: event.playerId,
    }
    const existingIndex = this.events.findIndex(
      (existing) => existing.id === id
    )
    if (existingIndex >= 0) this.events[existingIndex] = card
    else this.events.push(card)
    this.eventsDirty = true
  }

  private refreshAuxiliaryAnnotations() {
    const previousPenalties = new Set<number>()
    for (const [key, point] of this.tactical) {
      if (point.annotations?.includes("penaltyKick")) previousPenalties.add(key)
      const annotations = point.annotations?.filter(
        (annotation) =>
          annotation !== "clearCutChance" && annotation !== "halfChance" && annotation !== "penaltyKick"
      )
      if (annotations?.length !== point.annotations?.length)
        this.tactical.set(key, { ...point, annotations })
    }
    attachAuxiliaryEventAnnotations(
      this.tactical,
      [...this.nativeEvents.values()].map((state) => state.event)
    )
    for (const [key, point] of this.tactical) {
      if (previousPenalties.has(key) !== !!point.annotations?.includes("penaltyKick"))
        this.possessionHistory?.invalidateFrom(point.tick)
    }
  }

  private appendMatchEvents(previous: RealtimeFrame, frame: RealtimeFrame) {
    const previousEventCount = this.events.length
    const previousPlayers = new Map(
      previous.players.map((player) => [player.playerId, player])
    )
    let identifiedHomeGoals = 0
    let identifiedAwayGoals = 0
    for (const player of frame.players) {
      const old = previousPlayers.get(player.playerId)
      if (!old) continue
      const goalDelta = Math.max(0, player.goals - old.goals)
      const assistDelta = Math.max(0, player.assists - old.assists)
      const ownGoalDelta = Math.max(0, player.ownGoals - old.ownGoals)
      for (let count = 0; count < goalDelta; count += 1) {
        this.events.push({
          id: `${frame.matchId}-player-${player.playerId}-goal-${player.goals - goalDelta + count + 1}-${frame.tick}`,
          type: "goal",
          minute: frameMinute(frame),
          tick: frame.tick,
          team: player.team,
          playerId: player.playerId,
        })
        if (player.team === "home") identifiedHomeGoals += 1
        else identifiedAwayGoals += 1
      }
      for (let count = 0; count < assistDelta; count += 1) {
        this.events.push({
          id: `${frame.matchId}-player-${player.playerId}-assist-${player.assists - assistDelta + count + 1}-${frame.tick}`,
          type: "assist_candidate",
          minute: frameMinute(frame),
          tick: frame.tick,
          team: player.team,
          playerId: player.playerId,
        })
      }
      for (let count = 0; count < ownGoalDelta; count += 1) {
        const scoringTeam = oppositeTeam(player.team)
        this.events.push({
          id: `${frame.matchId}-player-${player.playerId}-own-goal-${frame.tick}-${count}`,
          type: "own_goal",
          minute: frameMinute(frame),
          tick: frame.tick,
          team: player.team,
          playerId: player.playerId,
        })
        if (scoringTeam === "home") identifiedHomeGoals += 1
        else identifiedAwayGoals += 1
      }
    }
    appendUnidentifiedGoals(
      this.events,
      frame,
      "home",
      Math.max(0, frame.home.goals - previous.home.goals - identifiedHomeGoals)
    )
    appendUnidentifiedGoals(
      this.events,
      frame,
      "away",
      Math.max(0, frame.away.goals - previous.away.goals - identifiedAwayGoals)
    )
    if (this.events.length !== previousEventCount) this.eventsDirty = true
  }

  private appendXgChanges(previous: RealtimeFrame, frame: RealtimeFrame) {
    const previousPlayers = new Map(
      previous.players.map((player) => [player.playerId, player])
    )
    const playersByTeam: Record<TeamSide, PlayerXgDelta[]> = {
      home: [],
      away: [],
    }
    for (const player of frame.players) {
      const old = previousPlayers.get(player.playerId)
      if (!old) continue
      const delta = {
        playerId: player.playerId,
        shotDelta: (player.shots ?? 0) - (old.shots ?? 0),
        xgDelta: (player.xg ?? 0) - (old.xg ?? 0),
      }
      if (Math.abs(delta.xgDelta) > XG_EPSILON || delta.shotDelta !== 0) {
        playersByTeam[player.team].push(delta)
      }
    }

    for (const team of ["home", "away"] as const) {
      const teamXgDelta = frame[team].xg - previous[team].xg
      const teamShotDelta = frame[team].shots - previous[team].shots
      const players = playersByTeam[team]
      if (
        teamXgDelta < -XG_EPSILON ||
        players.some((player) => player.xgDelta < -XG_EPSILON)
      ) {
        this.applyNegativeXgCorrection(team, frame.tick, teamXgDelta, players)
      }
      if (
        teamXgDelta > XG_EPSILON ||
        teamShotDelta > 0 ||
        players.some(
          (player) => player.xgDelta > XG_EPSILON || player.shotDelta > 0
        )
      ) {
        this.pendingXgChanges.push({
          team,
          frameTick: frame.tick,
          displayTick: frame.displayTick,
          teamShotDelta: Math.max(0, teamShotDelta),
          teamXgDelta: Math.max(0, teamXgDelta),
          players: players.filter(
            (player) => player.xgDelta > XG_EPSILON || player.shotDelta > 0
          ),
        })
      }
    }
  }

  private resolvePendingXg(currentTick: number) {
    for (let changeIndex = 0; changeIndex < this.pendingXgChanges.length;) {
      const change = this.pendingXgChanges[changeIndex]
      const expectedShots = Math.max(
        1,
        change.teamShotDelta,
        change.players.reduce(
          (total, player) => total + Math.max(0, player.shotDelta),
          0
        )
      )
      const matchingPlayerIds = new Set(
        change.players
          .filter(
            (player) => player.shotDelta > 0 || player.xgDelta > XG_EPSILON
          )
          .map((player) => player.playerId)
      )
      const candidates = [...this.pendingShotCandidates.values()]
        .map((candidate) => ({
          candidate,
          point: this.tactical.get(candidate.sequenceIndex),
          event: this.nativeEvents.get(candidate.sequenceIndex)?.event,
        }))
        .filter(
          (
            entry
          ): entry is {
            candidate: PendingShotCandidate
            point: TacticalEventPoint
            event: RealtimeMomentumEvent
          } =>
            entry.point != null &&
            entry.event != null &&
            entry.point.team === change.team &&
            validShotCoordinates(entry.event) &&
            (Math.abs(change.frameTick - entry.candidate.firstSeenFrameTick) <=
              SHOT_MATCH_WINDOW_TICKS ||
              Math.abs(change.frameTick - entry.point.tick) <=
                SHOT_MATCH_WINDOW_TICKS)
        )
        .sort((left, right) =>
          compareShotCandidates(left, right, change, matchingPlayerIds)
        )

      if (candidates.length < expectedShots) {
        changeIndex += 1
        continue
      }

      const selected = candidates.slice(0, expectedShots)
      const playerXgTotal = selected.reduce((total, entry) => {
        const player = change.players.find(
          (candidate) => candidate.playerId === entry.point.playerId
        )
        return total + Math.max(0, player?.xgDelta ?? 0)
      }, 0)
      const totalXg =
        change.teamXgDelta > XG_EPSILON ? change.teamXgDelta : playerXgTotal

      for (const entry of selected) {
        const player = change.players.find(
          (candidate) => candidate.playerId === entry.point.playerId
        )
        const playerMatches =
          player != null &&
          (player.shotDelta > 0 || player.xgDelta > XG_EPSILON)
        const xg =
          selected.length === 1
            ? totalXg
            : playerXgTotal > XG_EPSILON
              ? totalXg * (Math.max(0, player?.xgDelta ?? 0) / playerXgTotal)
              : totalXg / selected.length
        const exact =
          selected.length === 1 &&
          change.teamShotDelta === 1 &&
          player?.shotDelta === 1 &&
          (player.xgDelta ?? 0) > XG_EPSILON &&
          candidates.filter(
            (candidate) => candidate.point.playerId === entry.point.playerId
          ).length === 1
        const confidence: XgShotConfidence = exact
          ? "exact"
          : playerMatches
            ? "matched"
            : "estimated"
        this.setXgShot(
          entry.candidate.sequenceIndex,
          toXgShotPoint(
            entry.point,
            entry.event.eventIndex,
            Math.max(0, xg),
            confidence
          )
        )
        this.pendingShotCandidates.delete(entry.candidate.sequenceIndex)
      }
      this.pendingXgChanges.splice(changeIndex, 1)
    }

    // A change from a future frame can only happen after restoring malformed
    // data; keep it pending rather than matching it across an unbounded range.
    void currentTick
  }

  private expirePendingXg(currentTick: number) {
    for (const [sequenceIndex, candidate] of this.pendingShotCandidates) {
      if (currentTick - candidate.lastSeenFrameTick > SHOT_MATCH_WINDOW_TICKS)
        this.pendingShotCandidates.delete(sequenceIndex)
    }
    this.pendingXgChanges = this.pendingXgChanges.filter(
      (change) => currentTick - change.frameTick <= SHOT_MATCH_WINDOW_TICKS
    )
  }

  private applyNegativeXgCorrection(
    team: TeamSide,
    frameTick: number,
    teamXgDelta: number,
    players: readonly PlayerXgDelta[]
  ) {
    const playerId = players.find(
      (player) => player.xgDelta < -XG_EPSILON
    )?.playerId
    const entry = [...this.xgShots.entries()]
      .filter(
        ([, candidate]) =>
          candidate.team === team &&
          Math.abs(candidate.tick - frameTick) <= SHOT_MATCH_WINDOW_TICKS &&
          (playerId == null || candidate.playerId === playerId)
      )
      .sort(
        ([, left], [, right]) =>
          Math.abs(left.tick - frameTick) - Math.abs(right.tick - frameTick) ||
          right.eventIndex - left.eventIndex
      )[0]
    if (!entry) return
    const [sequenceIndex, shot] = entry
    const playerDelta = players.find(
      (player) => player.playerId === shot.playerId
    )?.xgDelta
    const correction =
      teamXgDelta < -XG_EPSILON ? teamXgDelta : (playerDelta ?? 0)
    if (correction >= -XG_EPSILON) return
    this.setXgShot(sequenceIndex, {
      ...shot,
      xg: Math.max(0, shot.xg + correction),
    })
  }

  private setXgShot(sequenceIndex: number, shot: XgShotPoint) {
    this.xgShots.set(sequenceIndex, shot)
    this.xgShotsDirty = true
    this.possessionHistory?.invalidateFrom(shot.tick)
  }

  private refreshXgShotDetails() {
    for (const [sequenceIndex, shot] of this.xgShots) {
      const point = this.tactical.get(sequenceIndex)
      const event = this.nativeEvents.get(sequenceIndex)?.event
      if (!point || !event || !validShotCoordinates(event)) continue
      const refreshed = toXgShotPoint(
        point,
        event.eventIndex,
        shot.xg,
        shot.confidence
      )
      if (sameXgShotPoint(shot, refreshed)) continue
      this.setXgShot(sequenceIndex, refreshed)
    }
  }
}

function validShotCoordinates(event: RealtimeMomentumEvent) {
  return (
    Number.isFinite(event.lateralPosition) &&
    Number.isFinite(event.longitudinalPosition)
  )
}

function compareShotCandidates(
  left: {
    candidate: PendingShotCandidate
    point: TacticalEventPoint
  },
  right: {
    candidate: PendingShotCandidate
    point: TacticalEventPoint
  },
  change: PendingXgChange,
  matchingPlayerIds: ReadonlySet<number>
) {
  const leftPlayerRank = matchingPlayerIds.has(left.point.playerId) ? 0 : 1
  const rightPlayerRank = matchingPlayerIds.has(right.point.playerId) ? 0 : 1
  return (
    leftPlayerRank - rightPlayerRank ||
    Number(left.candidate.firstSeenFrameTick !== change.frameTick) -
      Number(right.candidate.firstSeenFrameTick !== change.frameTick) ||
    Math.abs(left.candidate.firstSeenFrameTick - change.frameTick) -
      Math.abs(right.candidate.firstSeenFrameTick - change.frameTick) ||
    Math.abs(left.point.tick - change.frameTick) -
      Math.abs(right.point.tick - change.frameTick) ||
    left.candidate.sequenceIndex - right.candidate.sequenceIndex
  )
}

function toXgShotPoint(
  point: TacticalEventPoint,
  eventIndex: number,
  xg: number,
  confidence: XgShotConfidence
): XgShotPoint {
  return {
    id: point.id,
    sequenceIndex: point.sequenceIndex,
    eventIndex,
    team: point.team,
    playerId: point.playerId || undefined,
    tick: point.tick,
    displayTick: point.displayTick,
    minute: point.minute,
    x: point.x,
    y: point.y,
    xg,
    metricId: point.metricId as XgShotPoint["metricId"],
    nativeEventType: point.nativeEventType,
    annotations: point.annotations,
    confidence,
  }
}

function sameXgShotPoint(left: XgShotPoint, right: XgShotPoint) {
  return (
    left.id === right.id &&
    left.sequenceIndex === right.sequenceIndex &&
    left.eventIndex === right.eventIndex &&
    left.team === right.team &&
    left.playerId === right.playerId &&
    left.tick === right.tick &&
    left.displayTick === right.displayTick &&
    left.minute === right.minute &&
    left.x === right.x &&
    left.y === right.y &&
    left.metricId === right.metricId &&
    left.nativeEventType === right.nativeEventType &&
    left.confidence === right.confidence &&
    sameAnnotations(left.annotations, right.annotations)
  )
}

function sameAnnotations(
  left: XgShotPoint["annotations"],
  right: XgShotPoint["annotations"]
) {
  return (
    left === right ||
    (left?.length === right?.length &&
      left?.every((annotation, index) => annotation === right?.[index]))
  )
}

export function nativeMomentumEventToTacticalPoint(
  frame: RealtimeFrame,
  item: RealtimeMomentumEvent,
  clock?: MatchPeriodTimeline
): TacticalEventPoint | undefined {
  const halfWidth = validPitchHalf(frame.halfPitchWidth)
  const halfLength = validPitchHalf(frame.halfPitchLength)
  const metricId = nativeMomentumEventMetric(item.eventType)
  if (!halfWidth || !halfLength || !metricId) return undefined
  const rotate = eventHomeAttackDirection(item) < 0
  const rotateValue = (value: number | null | undefined) => {
    const finite = finiteCoordinate(value)
    return finite == null ? undefined : rotate ? -finite : finite
  }
  const anchorLateral = rotate ? -item.lateralPosition : item.lateralPosition
  const anchorLongitudinal = rotate
    ? -item.longitudinalPosition
    : item.longitudinalPosition
  const startLateral = rotateValue(item.trajectoryStartLateralPosition)
  const startLongitudinal = rotateValue(
    item.trajectoryStartLongitudinalPosition
  )
  const endLateral = rotateValue(item.trajectoryEndLateralPosition)
  const endLongitudinal = rotateValue(item.trajectoryEndLongitudinalPosition)
  const displayTick = clock?.displayTick(item.tick) ?? Math.max(0, item.tick)
  return {
    id: `${frame.matchId}-native-momentum-${item.sequenceIndex}`,
    metricId,
    metricIds: nativeMomentumEventMetricIds(item, metricId),
    playerId: item.playerId,
    receiverPlayerId: item.receiverPlayerId || undefined,
    team: item.team,
    tick: item.tick,
    displayTick,
    minute: Math.floor(displayTick / 240),
    x: normalize(anchorLongitudinal, -halfLength, halfLength),
    y: normalize(anchorLateral, -halfWidth, halfWidth),
    anchorX: normalize(anchorLongitudinal, -halfLength, halfLength),
    anchorY: normalize(anchorLateral, -halfWidth, halfWidth),
    trajectoryStartX:
      startLongitudinal == null
        ? undefined
        : normalize(startLongitudinal, -halfLength, halfLength),
    trajectoryStartY:
      startLateral == null
        ? undefined
        : normalize(startLateral, -halfWidth, halfWidth),
    trajectoryPoints: normalizeMomentumTrajectory(
      item,
      rotate,
      halfWidth,
      halfLength
    ),
    endX:
      endLongitudinal == null
        ? undefined
        : normalize(endLongitudinal, -halfLength, halfLength),
    endY:
      endLateral == null
        ? undefined
        : normalize(endLateral, -halfWidth, halfWidth),
    nativeEventType: item.eventType,
    flags: item.flags,
    sequenceIndex: item.sequenceIndex,
    completionTick: item.completionTick,
    annotations: nativeMomentumEventAnnotations(item),
  }
}

function normalizeMomentumTrajectory(
  event: RealtimeMomentumEvent,
  rotate: boolean,
  halfWidth: number,
  halfLength: number
) {
  let points = (event.trajectoryPoints ?? []).filter(
    (point) =>
      Number.isFinite(point.lateralPosition) &&
      Number.isFinite(point.longitudinalPosition)
  )
  if (points.length === 0) {
    const startLateral = finiteCoordinate(event.trajectoryStartLateralPosition)
    const startLongitudinal = finiteCoordinate(
      event.trajectoryStartLongitudinalPosition
    )
    const endLateral = finiteCoordinate(event.trajectoryEndLateralPosition)
    const endLongitudinal = finiteCoordinate(
      event.trajectoryEndLongitudinalPosition
    )
    if (
      startLateral != null &&
      startLongitudinal != null &&
      endLateral != null &&
      endLongitudinal != null
    ) {
      points = [
        {
          lateralPosition: startLateral,
          longitudinalPosition: startLongitudinal,
        },
        { lateralPosition: endLateral, longitudinalPosition: endLongitudinal },
      ]
    }
  }
  return points.map((point) => ({
    x: normalize(
      rotate ? -point.longitudinalPosition : point.longitudinalPosition,
      -halfLength,
      halfLength
    ),
    y: normalize(
      rotate ? -point.lateralPosition : point.lateralPosition,
      -halfWidth,
      halfWidth
    ),
  }))
}

function appendUnidentifiedGoals(
  events: MatchEvent[],
  frame: RealtimeFrame,
  team: TeamSide,
  count: number
) {
  for (let index = 0; index < count; index += 1) {
    events.push({
      id: `${frame.matchId}-${team}-unknown-goal-${frame.tick}-${index}`,
      type: "goal",
      minute: frameMinute(frame),
      tick: frame.tick,
      team,
    })
  }
}

function frameMinute(frame: RealtimeFrame) {
  const tick = Number.isFinite(frame.displayTick)
    ? frame.displayTick
    : frame.tick
  return Math.floor(Math.max(0, tick) / 240)
}

function oppositeTeam(team: TeamSide): TeamSide {
  return team === "home" ? "away" : "home"
}

function validPitchHalf(value: number) {
  return Number.isFinite(value) && value > 0 ? value : undefined
}

function finiteCoordinate(value: number | null | undefined) {
  return value != null && Number.isFinite(value) ? value : undefined
}

function normalize(value: number, min: number, max: number) {
  if (!Number.isFinite(value)) return 50
  return Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100))
}
