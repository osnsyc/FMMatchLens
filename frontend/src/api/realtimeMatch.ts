import {
  FormationTimeline,
  playerFormation,
  repairLegacyFormation,
  formationMetadata,
} from "@/components/formation/formationProjection"
import { connectV1, LiveTail } from "./liveClient"
import type { V1Client } from "./v1Client"
import type { LiveMotionSource } from "@/api/liveMotionSource"
import { startTransition, useEffect, useRef, useState } from "react"

import { HeatmapDerivations } from "@/api/heatmap"
import {
  attachAuxiliaryEventAnnotations,
  nativeMomentumEventAnnotations,
  nativeMomentumEventMetric,
  nativeMomentumEventMetricIds,
} from "@/api/momentumEventSemantics"
import { HistoricalDerivations } from "@/api/replay/replayDerivations"
import { reuseMatchSnapshot } from "@/lib/matchSnapshotReuse"
import { cachedTacticalSnapshot, TacticalWireState } from "@/components/formation/tactics"
import {
  calculateRatingContribution,
  decodeArchiveRatingInputs,
  decodeRealtimeRatingInputs,
  decodeLiveRatingInputs,
  observedRatingWeightConfiguration,
  type RatingWeightConfiguration,
} from "@/lib/ratingCalculator"
import {
  backendWebSocketUrl,
  defaultBackendUrl,
  loadBackendUrl,
} from "@/api/backend"

import type {
  FormationSnapshot,
  TacticalSnapshot,
  MatchPlayer,
  MatchEvent,
  MatchSnapshot,
  MatchMomentumPoint,
  HeatmapSnapshot,
  PlayerStats,
  PlayerTacticalAssignment,
  PlayerAttributes,
  PlayerProfile,
  PlayerPositionFamiliarities,
  TeamSide,
  TeamStats,
  TacticalEventPoint,
  XgShotPoint,
  XgTimelinePoint,
} from "@/types/match"

const liveFramePageSize = 2_400

export type RealtimeTeam = {
  openPlayXa?: number
  clearances?: number
  aerialsLost?: number
  interceptions?: number
  shortPassesAttempted?: number
  shortPassesCompleted?: number
  mediumPassesAttempted?: number
  mediumPassesCompleted?: number
  longPassesAttempted?: number
  longPassesCompleted?: number
  switchesAttempted?: number
  switchesCompleted?: number
  pressesAttempted?: number
  pressesWon?: number
  flaggedClearances?: number
  passesDefensiveThird?: number
  passesMiddleThird?: number
  passesCompletedDefensiveThird?: number
  passesCompletedMiddleThird?: number
  passesCompletedAttackingThird?: number
  longShots?: number
  blocksAllTypes?: number
  penaltyAttempts?: number
  penalties?: number
  halfChances?: number
  hitWoodwork?: number
  ownGoals?: number
  savesHeld?: number
  savesParried?: number
  savesTipped?: number
  penaltiesFaced?: number
  penaltiesSavedByOpponent?: number
  defensiveBlocks?: number
  freeKicks?: number
  throwIns?: number
  defensiveActionsZone0?: number
  defensiveActionsZone1?: number
  defensiveActionsZone2?: number
  defensiveActionsZone3?: number
  defensiveActionsZone4?: number
  defensiveActionsZone5?: number
  possessionWonZone0?: number
  possessionWonZone1?: number
  possessionWonZone2?: number
  possessionWonZone3?: number
  possessionWonZone4?: number
  possessionWonZone5?: number
  possessionLostZone0?: number
  possessionLostZone1?: number
  possessionLostZone2?: number
  possessionLostZone3?: number
  possessionLostZone4?: number
  possessionLostZone5?: number
  goals: number
  xg: number
  possessionTime: number
  shots: number
  shotsOnTarget: number
  firstHalfShots: number
  secondHalfShots: number
  shotsOffTarget: number
  blockedShots: number
  clearCutChances: number
  passes: number
  passesCompleted: number
  crosses: number
  crossesCompleted: number
  aerials: number
  aerialsWon: number
  progressivePasses: number
  finalThirdPasses: number
  tacklesAttempted: number
  tacklesWon: number
  fouls: number
  corners: number
  offsides: number
  yellowCards: number
  redCards: number
}

export type RealtimePlayer = PlayerStats & {
  npxg?: number
  xgFaced?: number
  xgOnTargetFaced?: number
  subbedOnTick?: number
  leftPitchTick?: number
  longShots?: number
  halfChances?: number
  injuredOffMinute?: number
  yellowCardMinute?: number
  sentOffMinute?: number
  shortPassesAttempted?: number
  shortPassesCompleted?: number
  mediumPassesAttempted?: number
  mediumPassesCompleted?: number
  longPassesAttempted?: number
  longPassesCompleted?: number
  switchesAttempted?: number
  switchesCompleted?: number
  keyHeaders?: number
  blocksAllTypes?: number
  directFreeKickGoals?: number
  flaggedClearances?: number
  goalsOutsideBox?: number
  freeKickShots?: number
  slot: number
  playerId: number
  team: TeamSide
  isBallHolder: boolean
  x: number
  y: number
  /** Integer wire value; divide by 100 for m/s. */
  speedCentimetersPerSecond?: number
  angleDegrees?: number
  rating: number
  isSubstitute: boolean
  isOnPitch: boolean
  subbedOnMinute: number
  subbedOffMinute: number
  penalties: number
  ownGoals: number
  shotsFaced: number
  savesHeld: number
  savesParried: number
  savesTipped: number
  ratingInputs?: RealtimeRatingInputs
  archiveRatingInputs?: ArchiveRatingInputs
  ratingContribution?: RatingContribution
}

/** Raw per-player team context used by terminal goal-event awards. */
export type RatingEventContext = {
  teamAEventCounterCandidate: number
  teamBEventCounterCandidate: number
  teamAEventAdjustmentCandidate: number
  teamBEventAdjustmentCandidate: number
}

/** Compact binary-archive input retained until its frame is displayed. */
export type ArchiveRatingInputs = Partial<RatingEventContext> & {
  /** The 36 archive-only bytes not already represented by RealtimePlayer stats. */
  statsPacked: Uint8Array
  internalW25: number
  internalW24: number
  specialW2C: number
  specialW2D: number
  specialW2E: number
  specialW2F: number
  specialW30: number
  specialW31: number
  internalScore: number
  specialConditionA: number
  specialConditionB: number
  inPossessionRoleDuty: bigint
  outOfPossessionRoleDuty: bigint
  totalEligibleDuration: number
  classificationDurations: RatingClassificationDuration[]
  qualityFlags: string[]
  ratingEvents: Uint8Array[]
}

export type RealtimeRatingInputs = Partial<RatingEventContext> & {
  /** Base64-encoded 36-byte rating-only stat vector. */
  statsPacked: string
  internalW25: number
  internalW24: number
  specialW2C: number
  specialW2D: number
  specialW2E: number
  specialW2F: number
  specialW30: number
  specialW31: number
  rawInternalRating: number
  specialConditionA: number
  specialConditionB: number
  /** Decimal uint64 strings preserve the raw role/duty values losslessly over JSON. */
  inPossessionRoleDuty: string
  outOfPossessionRoleDuty: string
  totalEligibleDuration: number
  ratingEventsCommonLength: number
  ratingEventsTail: string[]
}

export type RealtimeRatingModel = {
  ratingBaseCondition: number
  matchPhase: number
  eventRewardBranch: number
  activeBaseline: number
  homeBackgroundInput: number
  awayBackgroundInput: number
}

export type RatingContribution = {
  nativeRating: number
  internalScore: number
  groupContributionsPreFactor: Record<RatingContributionGroup, number>
  groupContributionsPostFactor: Record<RatingContributionGroup, number>
  preFactorTotal: number
  selectedFactorIndex: number
  selectedBaseFactor: number
  effectiveFactor: number
  globalFactorAdjustment: number
  predictedInternalScore: number
  reconstructionResidual: number
  classificationDurations: RatingClassificationDuration[]
  qualityFlags: string[]
  terms: RatingContributionTerm[]
  limitation: string
}

export type RatingContributionGroup =
  | "BaseContext" | "Shooting" | "Creativity" | "Passing" | "Defence" | "Goalkeeping"

export type RatingClassificationDuration = {
  categoryBit: number
  duration: number
}

export type RatingContributionTerm = {
  index: number
  categoryBit: number
  group: RatingContributionGroup
  input: number
  coefficient: number
  contribution: number
  postFactorContribution: number
  confidence: string
}

export type RealtimeFrame = {
  legacyFormation?: boolean
  tactics?: TacticalSnapshot | null
  tacticsUnchangedFrom?: number
  sequence: number
  matchId: string
  tick: number
  displayTick: number
  period: number
  ratingModel?: RealtimeRatingModel
  capturedUnixMilliseconds: number
  possessionTeam?: TeamSide
  ballHolderPlayerId?: number
  /** Integer wire values in centimeters. */
  ballXCentimeters: number
  ballYCentimeters: number
  ballZCentimeters: number
  halfPitchWidth: number
  halfPitchLength: number
  momentumEvents: RealtimeMomentumEvent[]
  momentumEventUpdates?: RealtimeMomentumEventUpdate[]
  momentum: RealtimeMomentumPoint[]
  rollingMomentum: RealtimeMomentumPoint[]
  home: RealtimeTeam
  away: RealtimeTeam
  players: RealtimePlayer[]
}

export type RealtimeMomentumEvent = {
  eventIndex: number
  tick: number
  lateralPosition: number
  longitudinalPosition: number
  trajectoryStartLateralPosition?: number | null
  trajectoryStartLongitudinalPosition?: number | null
  trajectoryEndLateralPosition?: number | null
  trajectoryEndLongitudinalPosition?: number | null
  trajectoryPoints?: Array<{
    lateralPosition: number
    longitudinalPosition: number
  }> | null
  team: TeamSide
  playerSlot: number
  playerId: number
  receiverPlayerSlot: number
  receiverPlayerId: number
  eventType: number
  flags: number
  sequenceIndex: number
  completionTick: number
}

export type RealtimeMomentumEventUpdate = {
  updateSequence: number
  operation: "add" | "update"
  sequenceIndex: number
  revision: number
  event: RealtimeMomentumEvent
}

export type RealtimeMomentumPoint = {
  value: number
  timeTicks: number
  homeWeight: number
  awayWeight: number
}

export type RealtimePlayerMetadata = {
  slot: number
  playerId: number
  uid?: number
  team: TeamSide
  shirtNumber?: number
  squadNumber?: number
  shirtName?: string
  position?: string
  positionFamiliarities?: PlayerPositionFamiliarities
  inPossession?: PlayerTacticalAssignment
  outOfPossession?: PlayerTacticalAssignment
  firstName?: string
  secondName?: string
  commonName?: string
  displayName: string
  portraitPath?: string
  profile?: PlayerProfile
  attributes?: PlayerAttributes
}

export type RealtimeTeamMetadata = {
  uid?: number
  clubUid?: number
  name: string
  backgroundColour?: number
  foregroundColour?: number
  outlineColour?: number
  iconForegroundColor?: number
  iconBackgroundColor?: number
  shirtBackgroundColor?: number
  shirtForegroundColor?: number
  shirtOutlineColor?: number
  goalkeeperShirtBackgroundColor?: number
  goalkeeperShirtForegroundColor?: number
  goalkeeperShirtOutlineColor?: number
  shirtStyle?: number
  shirtBackType?: number
  goalkeeperShirtStyle?: number
  goalkeeperShirtBackType?: number
  shirtNumberColor?: number
  shirtNumberOutlineColor?: number
  goalkeeperShirtNumberColor?: number
  goalkeeperShirtNumberOutlineColor?: number
  logoPath?: string
  manager?: RealtimeManagerMetadata
}

export type RealtimeManagerMetadata = {
  uid?: number
  firstName?: string
  secondName?: string
  isHumanControlled: boolean
}

export type RealtimeCompetitionMetadata = {
  uid?: number
  name?: string
  logoPath?: string
  primaryColour?: number
  secondaryColour?: number
  tertiaryColour?: number
}

export type RealtimeMatchMetadata = {
  /** Player of the match Person UID; zero when absent or not finalized. */
  pomUid?: number
  matchId: string
  startedUnixMilliseconds: number
  capturedTick: number
  matchDate?: string
  stageName?: string | null
  roundName?: string | null
  legName?: string | null
  halfPitchWidth?: number
  halfPitchLength?: number
  competition?: RealtimeCompetitionMetadata
  home: RealtimeTeamMetadata
  away: RealtimeTeamMetadata
  players: RealtimePlayerMetadata[]
}

type RealtimeEnvelope = {
  type: string
  payload: unknown
}

type RealtimeFrameSlice = {
  matchId?: string
  status: string
  totalFrameCount: number
  frames: RealtimeFrame[]
}

/** Incremental historical state. Each accepted frame is visited exactly once. */
/** @deprecated Legacy parity oracle; live and replay use HistoricalDerivations. */
export class LegacyLiveDerivations {
  private previous?: RealtimeFrame
  private xg: XgTimelinePoint[] = [{ minute: 0, home: 0, away: 0 }]
  private events: MatchEvent[] = []
  private tactical = new Map<number, TacticalEventPoint>()
  private momentum = new Map<number, MatchMomentumPoint>()
  private rollingMomentum = new Map<number, MatchMomentumPoint>()
  private heatmaps = new HeatmapDerivations()

  reset() {
    this.previous = undefined
    this.xg = [{ minute: 0, home: 0, away: 0 }]
    this.events = []
    this.tactical.clear()
    this.momentum.clear()
    this.rollingMomentum.clear()
    this.heatmaps.reset()
  }

  append(frames: readonly RealtimeFrame[]) {
    for (const frame of frames) this.appendFrame(frame)
  }

  snapshot(currentTick: number) {
    return {
      xg: [...this.xg],
      events: [...this.events],
      tactical: [...this.tactical.values()].sort(
        (left, right) => left.tick - right.tick
      ),
      heatmaps: this.heatmaps.snapshot(),
      momentum: [...this.momentum.values()]
        .filter((point) => point.timeTicks <= currentTick + 1_200)
        .sort((left, right) => left.timeTicks - right.timeTicks),
      rollingMomentum: [...this.rollingMomentum.values()].sort(
        (left, right) => left.timeTicks - right.timeTicks
      ),
    }
  }

  private appendFrame(frame: RealtimeFrame) {
    const minute = frameMinute(frame)
    const xgPoint = { minute, home: frame.home.xg, away: frame.away.xg }
    const lastXg = this.xg.at(-1)
    if (lastXg?.minute === minute) this.xg[this.xg.length - 1] = xgPoint
    else this.xg.push(xgPoint)

    for (const point of frame.momentum) {
      if (!Number.isFinite(point.value) || !Number.isFinite(point.timeTicks))
        continue
      this.momentum.set(point.timeTicks, {
        ...point,
        minute: (point.timeTicks + 1) / 240,
      })
    }
    for (const point of frame.rollingMomentum) {
      if (!Number.isFinite(point.value) || !Number.isFinite(point.timeTicks))
        continue
      this.rollingMomentum.set(point.timeTicks, {
        ...point,
        minute: point.timeTicks / 240,
      })
    }

    this.appendNativeMomentumEvents(frame)
    const previous = this.previous
    if (previous) {
      this.appendEvents(previous, frame)
    }
    this.heatmaps.append([frame])
    this.previous = frame
  }

  private appendEvents(previous: RealtimeFrame, frame: RealtimeFrame) {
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
  }

  private appendNativeMomentumEvents(frame: RealtimeFrame) {
    const halfWidth = validPitchHalf(frame.halfPitchWidth)
    const halfLength = validPitchHalf(frame.halfPitchLength)
    if (!halfWidth || !halfLength) return
    for (const item of frame.momentumEvents) {
      if (item.eventType === 20 || item.eventType === 21) {
        const type = item.eventType === 20 ? "yellow_card" : "red_card"
        const id = `${frame.matchId}-native-${type}-${item.sequenceIndex}`
        if (!this.events.some((event) => event.id === id)) {
          const displayTick = nativeMomentumEventDisplayTick(frame, item)
          this.events.push({
            id,
            type,
            minute: Math.floor(displayTick / 240),
            tick: item.tick,
            team: item.team,
            playerId: item.playerId,
          })
        }
      }
      const metricId = nativeMomentumEventMetric(item.eventType)
      if (!metricId) continue
      const metricIds = nativeMomentumEventMetricIds(item, metricId)
      const rotateForDisplay = nativeMomentumEventNeedsDisplayRotation(item)
      const rawStartLateral = finiteCoordinate(
        item.trajectoryStartLateralPosition
      )
      const rawStartLongitudinal = finiteCoordinate(
        item.trajectoryStartLongitudinalPosition
      )
      const rawEndLateral = finiteCoordinate(item.trajectoryEndLateralPosition)
      const rawEndLongitudinal = finiteCoordinate(
        item.trajectoryEndLongitudinalPosition
      )
      const anchorLateral = rotateForDisplay
        ? -item.lateralPosition
        : item.lateralPosition
      const anchorLongitudinal = rotateForDisplay
        ? -item.longitudinalPosition
        : item.longitudinalPosition
      const trajectoryStartLateral =
        rawStartLateral == null
          ? undefined
          : rotateForDisplay
            ? -rawStartLateral
            : rawStartLateral
      const trajectoryStartLongitudinal =
        rawStartLongitudinal == null
          ? undefined
          : rotateForDisplay
            ? -rawStartLongitudinal
            : rawStartLongitudinal
      const endLateral =
        rawEndLateral == null
          ? undefined
          : rotateForDisplay
            ? -rawEndLateral
            : rawEndLateral
      const endLongitudinal =
        rawEndLongitudinal == null
          ? undefined
          : rotateForDisplay
            ? -rawEndLongitudinal
            : rawEndLongitudinal
      const trajectoryPoints = normalizeMomentumTrajectory(
        item,
        rotateForDisplay,
        halfWidth,
        halfLength
      )
      const displayTick = nativeMomentumEventDisplayTick(frame, item)
      this.tactical.set(item.sequenceIndex, {
        id: `${frame.matchId}-native-momentum-${item.sequenceIndex}`,
        metricId,
        metricIds,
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
          trajectoryStartLongitudinal == null
            ? undefined
            : normalize(trajectoryStartLongitudinal, -halfLength, halfLength),
        trajectoryStartY:
          trajectoryStartLateral == null
            ? undefined
            : normalize(trajectoryStartLateral, -halfWidth, halfWidth),
        trajectoryPoints,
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
      })
    }
  }
}

export function useRealtimeMatch(
  enabled = true,
  backendUrl = defaultBackendUrl,
  motionSource?: LiveMotionSource,
  v1?: V1Client
): MatchSnapshot | null {
  const [match, setMatch] = useState<{ value: MatchSnapshot; backendUrl: string; v1?: V1Client } | null>(null)
  const metadata = useRef<RealtimeMatchMetadata | null>(null)
  const enabledRef = useRef(enabled)

  useEffect(() => {
    enabledRef.current = enabled
  }, [enabled])

  useEffect(() => {
    // Do not even create the localhost WebSocket or issue an API request until
    // the caller explicitly enables live connectivity.
    motionSource?.reset()
    motionSource?.resetMovement()
    if (!enabled) return

    const apiBase = backendUrl
    const webSocketUrl = backendWebSocketUrl(backendUrl)

    let disposed = false
    let connectionGeneration = 0
    let controller = new AbortController()
    const liveFetch: typeof fetch = (input, init) =>
      fetch(input, { ...init, signal: controller.signal })
    let socket: WebSocket | null = null
    let reconnectTimer: number | undefined
    let latestFrame: RealtimeFrame | null = null
    let liveRatingInputs = new Map<number, ArchiveRatingInputs>()
    let historyRatingInputs = new Map<number, ArchiveRatingInputs>()
    const liveTactics = new TacticalWireState()
    const historyTactics = new TacticalWireState()
    const liveRatingContributions = new RatingContributionResolverCache()
    const ratingConfiguration = observedRatingWeightConfiguration
    let historyMatchId = ""
    let historyLastTick = -1
    let historyLastSequence = -1
    let isFullTime = false
    let reportDataReady = false
    let metadataSynced = false
    let formations = new FormationTimeline()
    let publishedSnapshot: MatchSnapshot | undefined
    let derived = new HistoricalDerivations()
    let historical = derived.snapshot(0)
    let syncing = false
    let syncPending = false

    const fetchMetadata = async () => {
      const generation = connectionGeneration
      metadataSynced = false
      try {
        const response = await liveFetch(`${apiBase}/api/match/meta`, {
          cache: "no-store",
        })
        if (!response.ok) return false
        const next = (await response.json()) as RealtimeMatchMetadata | null
        if (
          disposed ||
          generation !== connectionGeneration ||
          (next?.matchId &&
            latestFrame?.matchId &&
            next.matchId !== latestFrame.matchId)
        )
          return false
        const changed =
          JSON.stringify(next) !== JSON.stringify(metadata.current)
        if (changed) metadata.current = next
        if (latestFrame && next?.matchId === latestFrame.matchId) {
          const hydrated = hydratePitchDimensions(latestFrame, next)
          if (hydrated !== latestFrame) {
            latestFrame = hydrated
            motionSource?.publish(latestFrame, false)
          }
        }
        metadataSynced = Boolean(
          next?.matchId && next.matchId === latestFrame?.matchId
        )
        return changed
      } catch {
        // Metadata is retried on future snapshots.
        return false
      }
    }

    const publish = (frame: RealtimeFrame | null, lowPriority: boolean) => {
      if (disposed || !enabledRef.current || !frame) return
      const commit = () => {
        publishedSnapshot = toMatchSnapshot(
          frame,
          historical.xgTimeline,
          metadata.current,
          historical.events,
          historical.heatmaps,
          historical.tacticalEvents,
          historical.xgShots,
          historical.momentum,
          historical.rollingMomentum,
          formationSnapshotsAt(
            formations.frames,
            frame.tick,
            () => metadata.current
          ),
          publishedSnapshot,
          true,
          ratingConfiguration,
          undefined,
          liveRatingContributions
        )
        publishedSnapshot = {
          ...publishedSnapshot,
          isFullTime,
          reportDataReady: reportDataReady &&
            historyLastTick === frame.tick &&
            historyLastSequence === frame.sequence,
        }
        setMatch({ value: publishedSnapshot, backendUrl, v1 })
      }
      if (lowPriority) startTransition(commit)
      else commit()
    }

    const resetFor = (matchId: string, force = false) => {
      if (!force && historyMatchId === matchId) return
      motionSource?.reset()
      motionSource?.resetMovement()
      motionSource?.setStatus("buffering")
      historyMatchId = matchId
      historyLastTick = -1
      historyLastSequence = -1
      isFullTime = false
      reportDataReady = false
      metadataSynced = false
      formations = new FormationTimeline()
      liveRatingInputs = new Map()
      historyRatingInputs = new Map()
      liveRatingContributions.clear()
      publishedSnapshot = undefined
      derived = new HistoricalDerivations()
      historical = derived.snapshot(0)
      if (metadata.current?.matchId !== matchId) metadata.current = null
    }

    if (v1) {
      let tail = new LiveTail()
      metadata.current = null
      let current: RealtimeFrame | undefined
      const hydrate = (raw: RealtimeFrame) =>
        hydrateRealtimeRatingFrame(hydratePitchDimensions(raw, metadata.current), historyRatingInputs)
      const commitHistory = (frames: RealtimeFrame[]) => {
        if (!frames.length) return
        for (const frame of frames) formations.append(frame, metadata.current)
        derived.append(frames)
        motionSource?.ingestMovementFrames(frames)
        historical = derived.snapshot(frames.at(-1)!.tick)
      }
      const stop = connectV1(v1, {
        reset(matchId) {
          resetFor(matchId, true)
          latestFrame = null
          metadata.current = null
          current = undefined
          tail = new LiveTail()
          setMatch(null)
        },
        disconnected() { motionSource?.setStatus("disconnected") },
        metadata(value) {
          metadata.current = value
          if (current) {
            current = hydratePitchDimensions(current, value)
            motionSource?.publish(current, false)
            publish(current, true)
          }
        },
        current(frame) {
          current = hydrate(frame)
          motionSource?.publish(current, false)
          publish(current, false)
        },
        motion(message) {
          if (!current || !message.live.summary || current.matchId !== message.live.matchId) return
          const summary = message.live.summary
          const sample = message.motion as unknown as {
            source: { tick: number; displayTick: number; captureSequence: string; period: number }
            ballPosition?: { x: number; y: number; z: number }
            players: { playerId: string; position?: { x: number; y: number }; isOnPitch: boolean;
              isBallHolder: boolean; movement?: { speedMetersPerSecond: number; angleDegrees: number } }[]
          }
          const ball = sample.ballPosition
          const byId = new Map(sample.players.map(p => [Number(p.playerId), p]))
          current = {
            ...current, tick: sample.source.tick, displayTick: sample.source.displayTick, period: sample.source.period,
            sequence: Number(sample.source.captureSequence),
            home: { ...current.home, goals: summary.homeGoals },
            away: { ...current.away, goals: summary.awayGoals },
            ballHolderPlayerId: summary.ballHolderPlayerId ? Number(summary.ballHolderPlayerId) : undefined,
            possessionTeam: (summary.possessionTeam ?? undefined) as TeamSide | undefined,
            ballXCentimeters: ball ? ball.x * 100 : NaN,
            ballYCentimeters: ball ? ball.y * 100 : NaN,
            ballZCentimeters: ball ? ball.z * 100 : NaN,
            players: current.players.map(player => {
              const next = byId.get(player.playerId)
              return next ? {
                ...player, isOnPitch: next.isOnPitch, isBallHolder: next.isBallHolder,
                x: next.position?.x ?? player.x, y: next.position?.y ?? player.y,
                speedCentimetersPerSecond: next.movement ? next.movement.speedMetersPerSecond * 100 : undefined,
                angleDegrees: next.movement?.angleDegrees,
              } : player
            }),
          }
          motionSource?.publish(current)
          publish(current, false)
        },
        page(batch) {
          const { sealed, latest } = tail.push(batch, hydrate)
          commitHistory(sealed)
          if (!latest) return
          historyLastTick = latest.tick
          historyLastSequence = latest.sequence
          if (!current || latest.tick > current.tick ||
            (latest.tick === current.tick && latest.sequence >= current.sequence)) current = latest
          if (batch.last || !publishedSnapshot) {
            motionSource?.publish(current, false)
            publish(current, true)
          }
        },
        settled(finished) {
          if (finished) {
            const last = tail.finish()
            if (last) commitHistory([last])
            isFullTime = true
            reportDataReady = metadata.current?.matchId === current?.matchId
            motionSource?.setStatus("ended")
          }
          if (current) publish(current, true)
        },
      })
      return () => {
        disposed = true
        stop()
        motionSource?.reset()
        motionSource?.resetMovement()
      }
    }

    const applyTimelineStatus = (status: { matchId?: string; status: string }) => {
      if (
        status.status !== "ended" ||
        !status.matchId ||
        status.matchId !== latestFrame?.matchId
      )
        return
      motionSource?.setStatus("ended")
      if (isFullTime) return
      isFullTime = true
    }

    const syncHistory = async () => {
      if (!enabledRef.current) return
      if (syncing) {
        syncPending = true
        return
      }

      const generation = connectionGeneration
      syncing = true
      syncPending = false
      try {
        const fullTimeBeforeMetadata = isFullTime
        const metadataChanged = await fetchMetadata()
        let keepLoading = true
        let changed = false
        let completedFrame: RealtimeFrame | undefined
        while (!disposed && enabledRef.current && keepLoading) {
          // Re-read the last tick: the plugin can replace it with its final frame.
          const fromTick = Math.max(0, historyLastTick)
          const response = await liveFetch(
            `${apiBase}/api/match/frames?fromTick=${fromTick}&stride=1&limit=${liveFramePageSize}`
          )
          if (!response.ok) throw new Error("live frame read failed")
          const slice = (await response.json()) as RealtimeFrameSlice
          if (disposed || generation !== connectionGeneration) return
          // An old request may finish after the WebSocket has already switched
          // to a new match. Never let that response roll live state backwards.
          if (
            slice.matchId &&
            latestFrame?.matchId &&
            slice.matchId !== latestFrame.matchId
          )
            return
          if (slice.matchId) resetFor(slice.matchId)
          applyTimelineStatus(slice)
          const hydratedFrames = slice.frames.map((frame) =>
            hydrateRealtimeRatingFrame(
              hydratePitchDimensions(historyTactics.hydrate(frame), metadata.current),
              historyRatingInputs
            )
          )
          const additions = hydratedFrames.filter(
            (frame) =>
              frame.tick > historyLastTick ||
              (frame.tick === historyLastTick &&
                frame.sequence > historyLastSequence)
          )
          for (const frame of additions)
            formations.append(frame, metadata.current)
          derived.append(additions)
          motionSource?.ingestMovementFrames(additions)
          if (additions.length > 0) {
            historyLastTick = additions.at(-1)!.tick
            historyLastSequence = additions.at(-1)!.sequence
          }
          changed ||= additions.length > 0
          keepLoading =
            slice.frames.length >= liveFramePageSize && additions.length > 0
          if (slice.status === "ended" && !keepLoading)
            completedFrame = hydratedFrames.at(-1)
        }
        if (disposed || generation !== connectionGeneration || !enabledRef.current)
          return
        if (completedFrame && completedFrame.matchId === latestFrame?.matchId) {
          // The final replacement can arrive over HTTP without another WS tick.
          if (
            completedFrame.tick > latestFrame.tick ||
            (completedFrame.tick === latestFrame.tick &&
              completedFrame.sequence >= latestFrame.sequence)
          )
            latestFrame = completedFrame
        }
        const nextReportDataReady = Boolean(
          completedFrame &&
          completedFrame.matchId === latestFrame?.matchId &&
          completedFrame.tick === latestFrame.tick &&
          completedFrame.sequence === latestFrame.sequence &&
          // A sync that began before full time may have fetched pre-POM metadata.
          // Wait for the next normal sync; no report-only request is necessary.
          fullTimeBeforeMetadata &&
          metadataSynced &&
          metadata.current?.matchId === latestFrame.matchId
        )
        const reportReadinessChanged = reportDataReady !== nextReportDataReady
        reportDataReady = nextReportDataReady
        if (changed)
          historical = derived.snapshot(latestFrame?.tick ?? historyLastTick)
        if (
          changed || metadataChanged || reportReadinessChanged ||
          publishedSnapshot?.isFullTime !== isFullTime
        ) publish(latestFrame, true)
      } catch {
        // WebSocket still keeps the current score/player state live. The next
        // low-frequency sync retries the missing historical range.
      } finally {
        syncing = false
        if (syncPending && !disposed && enabledRef.current) {
          syncPending = false
          void syncHistory()
        }
      }
    }

    const fetchCurrent = async () => {
      const generation = connectionGeneration
      try {
        const expected = latestFrame
        const response = await liveFetch(`${apiBase}/api/match/current`)
        if (!response.ok) return
        const rawFrame = (await response.json()) as RealtimeFrame | null
        if (
          disposed ||
          generation !== connectionGeneration ||
          latestFrame !== expected
        )
          return
        if (rawFrame?.matchId) {
          resetFor(rawFrame.matchId)
          const frame = hydrateRealtimeRatingFrame(
            hydratePitchDimensions(liveTactics.hydrate(rawFrame), metadata.current),
            liveRatingInputs
          )
          latestFrame = frame
          motionSource?.publish(frame, false)
          publish(frame, false)
        }
      } catch {
        // The plugin may not be running yet; reconnect and polling handle recovery.
      }
    }

    const connect = () => {
      if (disposed) return

      connectionGeneration++
      if (controller.signal.aborted) controller = new AbortController()
      socket = new WebSocket(webSocketUrl)
      const connection = socket
      socket.onopen = () => {
        if (disposed || socket !== connection) return
        motionSource?.reset()
        motionSource?.setStatus("buffering")
        if (enabledRef.current) {
          void fetchCurrent()
          void syncHistory()
        }
      }
      socket.onmessage = (event: MessageEvent<string>) => {
        if (disposed || socket !== connection) return
        try {
          const envelope = JSON.parse(event.data) as RealtimeEnvelope
          if (envelope.type === "realtime_tick") {
            const rawFrame = envelope.payload as RealtimeFrame
            if (!rawFrame?.matchId) return
            if (
              latestFrame?.matchId === rawFrame.matchId &&
              (rawFrame.tick < latestFrame.tick ||
                (rawFrame.tick === latestFrame.tick &&
                  rawFrame.sequence < latestFrame.sequence))
            )
              return
            resetFor(rawFrame.matchId)
            const frame = hydrateRealtimeRatingFrame(
              hydratePitchDimensions(liveTactics.hydrate(rawFrame), metadata.current),
              liveRatingInputs
            )
            latestFrame = frame
            motionSource?.publish(frame)
            // The 250ms WebSocket path only builds the current snapshot. No
            // historical scan, HTTP round-trip, or heatmap aggregation occurs.
            publish(frame, false)
          }
        } catch {
          // Ignore malformed or unrelated development messages.
        }
      }
      socket.onclose = () => {
        if (socket !== connection) return
        connectionGeneration++
        controller.abort()
        motionSource?.setStatus("disconnected")
        if (!disposed) {
          reconnectTimer = window.setTimeout(connect, 2_000)
        }
      }
      socket.onerror = () => socket?.close()
    }

    const syncTimer = window.setInterval(() => {
      if (enabledRef.current) void syncHistory()
    }, 1_000)
    connect()

    return () => {
      disposed = true
      controller.abort()
      motionSource?.reset()
      motionSource?.resetMovement()
      if (socket)
        socket.onopen =
          socket.onmessage =
          socket.onclose =
          socket.onerror =
            null
      if (reconnectTimer !== undefined) window.clearTimeout(reconnectTimer)
      window.clearInterval(syncTimer)
      socket?.close()
    }
  }, [backendUrl, enabled, motionSource, v1])

  return enabled && match?.backendUrl === backendUrl && match.v1 === v1 ? match.value : null
}

export function toMatchSnapshot(
  frame: RealtimeFrame,
  xgTimeline?: MatchSnapshot["xgTimeline"],
  metadata?: RealtimeMatchMetadata | null,
  events: MatchEvent[] = [],
  heatmaps: HeatmapSnapshot = { grids: new Map(), revision: 0 },
  tacticalEvents: TacticalEventPoint[] = [],
  xgShots: XgShotPoint[] = [],
  momentum: MatchMomentumPoint[] = [],
  rollingMomentum: MatchMomentumPoint[] = [],
  formationSnapshots?: FormationSnapshot[],
  previous?: MatchSnapshot,
  allowLocalAssets = true,
  ratingConfiguration?: RatingWeightConfiguration,
  cachedRatingContributions?: readonly (RatingContribution | undefined)[],
  ratingResolverCache?: RatingContributionResolverCache
): MatchSnapshot {
  const clockTick = Number.isFinite(frame.displayTick)
    ? frame.displayTick
    : frame.tick
  const minute = Math.floor(Math.max(0, clockTick) / 240)
  const second = Math.floor(Math.max(0, clockTick) / 4) % 60
  const venueMetadata = metadata?.matchId === frame.matchId ? metadata : undefined
  const playerMetadataBySlot = new Map(
    metadata?.players.map((player) => [player.slot, player]) ?? []
  )
  const homeClubUid = metadata?.home.clubUid
  const awayClubUid = metadata?.away.clubUid

  const next: MatchSnapshot = {
    competition: metadata?.competition ? {
      uid: metadata.competition.uid,
      name: metadata.competition.name,
      logoUrl: allowLocalAssets && metadata.competition.uid != null
        ? graphicsAssetUrl("comp", metadata.competition.uid, "logo")
        : archivedAssetUrl(metadata.competition.logoPath),
    } : undefined,
    pomUid: metadata?.pomUid ?? 0,
    tactics: cachedTacticalSnapshot(frame.tactics),
    matchId: frame.matchId,
    pitchDimensions: toPitchDimensions(venueMetadata) ?? toPitchDimensions(frame) ??
      (previous?.matchId === frame.matchId ? previous.pitchDimensions : undefined) ??
      { length: fallbackPitch.halfPitchLength * 2, width: fallbackPitch.halfPitchWidth * 2 },
    clock: {
      minute,
      second,
      elapsedMinute: Math.floor(Math.max(0, frame.tick) / 240),
      elapsedSecond: Math.floor(Math.max(0, frame.tick) / 4) % 60,
      elapsedTick: Math.max(0, frame.tick),
    },
    period: frame.period,
    score: { home: frame.home.goals, away: frame.away.goals },
    home: {
      uid: metadata?.home.uid,
      clubUid: homeClubUid,
      name: metadata?.home.name || "Home",
      colorSource: metadata?.home,
      logoPath: metadata?.home.logoPath,
      manager: metadata?.home.manager,
      logoUrl:
        allowLocalAssets && homeClubUid != null
          ? graphicsAssetUrl("club", homeClubUid, "logo")
          : archivedAssetUrl(metadata?.home.logoPath),
      stats: toTeamStats(frame.home),
    },
    away: {
      uid: metadata?.away.uid,
      clubUid: awayClubUid,
      name: metadata?.away.name || "Away",
      colorSource: metadata?.away,
      logoPath: metadata?.away.logoPath,
      manager: metadata?.away.manager,
      logoUrl:
        allowLocalAssets && awayClubUid != null
          ? graphicsAssetUrl("club", awayClubUid, "logo")
          : archivedAssetUrl(metadata?.away.logoPath),
      stats: toTeamStats(frame.away),
    },
    players: frame.players.map((player, index) => {
      const ratingContribution =
        cachedRatingContributions?.[index] ??
        (ratingResolverCache
          ? player.ratingContribution
          : calculatePlayerRatingContribution(
              player,
              frame.ratingModel,
              ratingConfiguration,
              frame.tick
            ))
      const resolveRatingContribution = ratingResolverCache?.resolverFor(
        player,
        frame.ratingModel,
        ratingConfiguration,
        frame.tick
      )
      const projected = playerFormation(
        frame.tactics,
        player,
        metadata && metadata.capturedTick <= frame.tick
          ? playerMetadataBySlot.get(player.slot)
          : undefined
      )
      return {
        ...toPlayer(
          ratingContribution ? { ...player, ratingContribution } : player,
          playerMetadataBySlot.get(player.slot),
          metadata?.matchDate,
          allowLocalAssets,
          resolveRatingContribution
        ),
        inPossession: projected.inPossession,
        outOfPossession: projected.outOfPossession,
      }
    }),
    events,
    heatmaps,
    tacticalEvents,
    xgShots,
    momentum,
    rollingMomentum,
    formationSnapshots,
    xgTimeline: xgTimeline?.length
      ? xgTimeline
      : appendXgPoint([{ minute: 0, home: 0, away: 0 }], {
          minute,
          home: frame.home.xg,
          away: frame.away.xg,
        }),
  }
  if (frame.tactics === undefined)
    next.players = repairLegacyFormation(next.players)
  return reuseMatchSnapshot(previous, next)
}

export class RatingContributionResolverCache {
  private readonly entries = new Map<number, RatingResolverEntry>()

  clear() {
    this.entries.clear()
  }

  resolverFor(
    player: RealtimePlayer,
    model: RealtimeRatingModel | undefined,
    configuration?: RatingWeightConfiguration,
    currentTick?: number,
  ) {
    if (player.ratingContribution) return () => player.ratingContribution
    if (!model || !configuration || (!player.archiveRatingInputs && !player.ratingInputs)) return undefined
    const previous = this.entries.get(player.slot)
    if (
      previous
      && previous.input === (player.archiveRatingInputs ?? player.ratingInputs)
      && previous.configuration === configuration
      && sameRatingModel(previous.model, model)
      && previous.eventTick === ratingEventTick(model, currentTick)
      && sameRatingPlayerSource(previous.player, player)
    ) return previous.resolve

    let calculated: RatingContribution | undefined
    let hasCalculated = false
    const resolve = () => {
      if (!hasCalculated) {
        calculated = calculatePlayerRatingContribution(player, model, configuration, currentTick)
        hasCalculated = true
      }
      return calculated
    }
    this.entries.set(player.slot, {
      input: player.archiveRatingInputs ?? player.ratingInputs!,
      configuration,
      model,
      player,
      eventTick: ratingEventTick(model, currentTick),
      resolve,
    })
    return resolve
  }
}

type RatingResolverEntry = {
  eventTick?: number
  input: ArchiveRatingInputs | RealtimeRatingInputs
  configuration: RatingWeightConfiguration
  model: RealtimeRatingModel
  player: RealtimePlayer
  resolve: () => RatingContribution | undefined
}

function ratingEventTick(model: RealtimeRatingModel, tick?: number) {
  return (model.ratingBaseCondition & 4) !== 0 ? tick : undefined
}

function sameRatingModel(
  left: RealtimeRatingModel,
  right: RealtimeRatingModel
) {
  return (
    left.ratingBaseCondition === right.ratingBaseCondition &&
    left.matchPhase === right.matchPhase &&
    left.eventRewardBranch === right.eventRewardBranch &&
    left.activeBaseline === right.activeBaseline &&
    left.homeBackgroundInput === right.homeBackgroundInput &&
    left.awayBackgroundInput === right.awayBackgroundInput
  )
}

function sameRatingPlayerSource(left: RealtimePlayer, right: RealtimePlayer) {
  return (
    left.team === right.team &&
    left.rating === right.rating &&
    left.xg === right.xg &&
    left.goals === right.goals &&
    left.penalties === right.penalties &&
    left.ownGoals === right.ownGoals &&
    left.shots === right.shots &&
    left.shotsOnTarget === right.shotsOnTarget &&
    left.savesHeld === right.savesHeld &&
    left.savesParried === right.savesParried &&
    left.savesTipped === right.savesTipped &&
    left.assists === right.assists &&
    left.dribbles === right.dribbles &&
    left.fouls === right.fouls &&
    left.fouled === right.fouled &&
    left.tacklesAttempted === right.tacklesAttempted &&
    left.tacklesWon === right.tacklesWon &&
    left.aerials === right.aerials &&
    left.aerialsWon === right.aerialsWon &&
    left.interceptions === right.interceptions &&
    left.clearances === right.clearances
  )
}

// Approximate native reset dimensions, used only until valid venue or frame dimensions arrive.
const fallbackPitch = { halfPitchWidth: 34.3125, halfPitchLength: 50.3250 }

/** Internal projection for legacy coordinate consumers; wire dimensions live in metadata. */
function hydratePitchDimensions(
  frame: RealtimeFrame,
  metadata?: RealtimeMatchMetadata | null,
): RealtimeFrame {
  const source = metadata?.matchId === frame.matchId && toPitchDimensions(metadata)
    ? metadata
    : toPitchDimensions(frame) ? frame : fallbackPitch
  if (frame.halfPitchWidth === source.halfPitchWidth &&
      frame.halfPitchLength === source.halfPitchLength) return frame
  return { ...frame, halfPitchWidth: source.halfPitchWidth!, halfPitchLength: source.halfPitchLength! }
}

function hydrateRealtimeRatingFrame(
  frame: RealtimeFrame,
  priorBySlot: Map<number, ArchiveRatingInputs>,
) {
  let changed = false
  const players = frame.players.map((player) => {
    if (player.archiveRatingInputs) {
      priorBySlot.set(player.slot, player.archiveRatingInputs)
      return player
    }
    if (!player.ratingInputs) return player
    try {
      const compact = decodeRealtimeRatingInputs(
        player.ratingInputs,
        priorBySlot.get(player.slot),
      )
      priorBySlot.set(player.slot, compact)
      changed = true
      return { ...player, ratingInputs: undefined, archiveRatingInputs: compact }
    } catch {
      return { ...player, ratingInputs: undefined, archiveRatingInputs: undefined }
    }
  })
  return changed ? { ...frame, players } : frame
}

export function calculateFrameRatingContributions(
  frame: RealtimeFrame,
  ratingConfiguration?: RatingWeightConfiguration,
): readonly (RatingContribution | undefined)[] {
  return frame.players.map((player) =>
    calculatePlayerRatingContribution(player, frame.ratingModel, ratingConfiguration, frame.tick)
  )
}

function calculatePlayerRatingContribution(
  player: RealtimePlayer,
  model: RealtimeRatingModel | undefined,
  ratingConfiguration?: RatingWeightConfiguration,
  currentTick?: number,
) {
  if (player.ratingContribution) return player.ratingContribution
  if (!model || !ratingConfiguration) return undefined
  if (player.archiveRatingInputs) {
    return calculateRatingContribution(
      decodeArchiveRatingInputs(player.archiveRatingInputs, player, model, ratingConfiguration, currentTick)
    )
  }
  if (player.ratingInputs) {
    return calculateRatingContribution(
      decodeLiveRatingInputs(player.ratingInputs, player, model, ratingConfiguration, currentTick)
    )
  }
  return undefined
}

export function toPitchDimensions(metadata?: {
  halfPitchWidth?: number
  halfPitchLength?: number
} | null) {
  const halfWidth = metadata?.halfPitchWidth
  const halfLength = metadata?.halfPitchLength
  return halfWidth != null &&
    halfLength != null &&
    Number.isFinite(halfWidth) &&
    Number.isFinite(halfLength) &&
    halfWidth > 0 &&
    halfLength > 0
    ? { length: halfLength * 2, width: halfWidth * 2 }
    : undefined
}

export function buildMomentumTimeline(
  frames: readonly RealtimeFrame[],
  throughIndex = frames.length - 1
): MatchMomentumPoint[] {
  const end = Math.min(Math.max(throughIndex, -1), frames.length - 1)
  if (end < 0) return []

  const points = new Map<number, MatchMomentumPoint>()
  for (let index = 0; index <= end; index += 1) {
    for (const point of frames[index].momentum) {
      if (!Number.isFinite(point.value) || !Number.isFinite(point.timeTicks))
        continue
      points.set(point.timeTicks, {
        ...point,
        minute: (point.timeTicks + 1) / 240,
      })
    }
  }

  // A first capture seeds all native phase points, including future zeroes.
  // Keep only completed bars and the currently active five-minute bar.
  const currentTick = frames[end].tick
  return [...points.values()]
    .filter((point) => point.timeTicks <= currentTick + 1_200)
    .sort((left, right) => left.timeTicks - right.timeTicks)
}

export function buildRollingMomentumTimeline(
  frames: readonly RealtimeFrame[],
  throughIndex = frames.length - 1
): MatchMomentumPoint[] {
  const end = Math.min(Math.max(throughIndex, -1), frames.length - 1)
  if (end < 0) return []

  const points = new Map<number, MatchMomentumPoint>()
  for (let index = 0; index <= end; index += 1) {
    for (const point of frames[index].rollingMomentum) {
      if (!Number.isFinite(point.value) || !Number.isFinite(point.timeTicks))
        continue
      points.set(point.timeTicks, {
        ...point,
        minute: point.timeTicks / 240,
      })
    }
  }

  return [...points.values()].sort(
    (left, right) => left.timeTicks - right.timeTicks
  )
}

export function buildXgTimeline(
  frames: readonly RealtimeFrame[],
  throughIndex = frames.length - 1
): XgTimelinePoint[] {
  let points: XgTimelinePoint[] = [{ minute: 0, home: 0, away: 0 }]
  const end = Math.min(Math.max(throughIndex, -1), frames.length - 1)

  for (let index = 0; index <= end; index += 1) {
    const frame = frames[index]
    points = appendXgPoint(points, {
      minute: frameMinute(frame),
      home: frame.home.xg,
      away: frame.away.xg,
    })
  }

  return points
}

export function buildMatchEvents(
  frames: readonly RealtimeFrame[],
  throughIndex = frames.length - 1
): MatchEvent[] {
  const end = Math.min(Math.max(throughIndex, -1), frames.length - 1)
  if (end < 0) return []

  const events: MatchEvent[] = []
  const nativeCards = new Set<number>()
  const appendNativeCards = (frame: RealtimeFrame) => {
    for (const item of frame.momentumEvents) {
      if (
        (item.eventType !== 20 && item.eventType !== 21) ||
        nativeCards.has(item.sequenceIndex)
      )
        continue
      nativeCards.add(item.sequenceIndex)
      const displayTick = nativeMomentumEventDisplayTick(frame, item)
      const type = item.eventType === 20 ? "yellow_card" : "red_card"
      events.push({
        id: `${frame.matchId}-native-${type}-${item.sequenceIndex}`,
        type,
        minute: Math.floor(displayTick / 240),
        tick: item.tick,
        team: item.team,
        playerId: item.playerId,
      })
    }
  }
  appendNativeCards(frames[0])
  let homeGoals = frames[0].home.goals
  let awayGoals = frames[0].away.goals
  const previousPlayers = new Map(
    frames[0].players.map((player) => [
      player.playerId,
      {
        goals: player.goals,
        assists: player.assists,
        ownGoals: player.ownGoals,
      },
    ])
  )

  for (let index = 1; index <= end; index += 1) {
    const frame = frames[index]
    const minute = frameMinute(frame)
    let identifiedHomeGoals = 0
    let identifiedAwayGoals = 0

    appendNativeCards(frame)

    for (const player of frame.players) {
      const previous = previousPlayers.get(player.playerId)
      if (previous) {
        const goalDelta = Math.max(0, player.goals - previous.goals)
        const assistDelta = Math.max(0, player.assists - previous.assists)
        const ownGoalDelta = Math.max(0, player.ownGoals - previous.ownGoals)

        for (let count = 0; count < goalDelta; count += 1) {
          events.push({
            id: `${frame.matchId}-player-${player.playerId}-goal-${player.goals - goalDelta + count + 1}-${frame.tick}`,
            type: "goal",
            minute,
            tick: frame.tick,
            team: player.team,
            playerId: player.playerId,
          })
          if (player.team === "home") identifiedHomeGoals += 1
          else identifiedAwayGoals += 1
        }

        for (let count = 0; count < assistDelta; count += 1) {
          events.push({
            id: `${frame.matchId}-player-${player.playerId}-assist-${player.assists - assistDelta + count + 1}-${frame.tick}`,
            type: "assist_candidate",
            minute,
            tick: frame.tick,
            team: player.team,
            playerId: player.playerId,
          })
        }

        for (let count = 0; count < ownGoalDelta; count += 1) {
          const scoringTeam = oppositeTeam(player.team)
          events.push({
            id: `${frame.matchId}-player-${player.playerId}-own-goal-${frame.tick}-${count}`,
            type: "own_goal",
            minute,
            tick: frame.tick,
            team: player.team,
            playerId: player.playerId,
          })
          if (scoringTeam === "home") identifiedHomeGoals += 1
          else identifiedAwayGoals += 1
        }
      }

      previousPlayers.set(player.playerId, {
        goals: player.goals,
        assists: player.assists,
        ownGoals: player.ownGoals,
      })
    }

    appendUnidentifiedGoals(
      events,
      frame,
      "home",
      Math.max(0, frame.home.goals - homeGoals - identifiedHomeGoals)
    )
    appendUnidentifiedGoals(
      events,
      frame,
      "away",
      Math.max(0, frame.away.goals - awayGoals - identifiedAwayGoals)
    )
    homeGoals = frame.home.goals
    awayGoals = frame.away.goals
  }

  return events
}

export function buildTacticalEvents(
  frames: readonly RealtimeFrame[],
  throughIndex = frames.length - 1
): TacticalEventPoint[] {
  const end = Math.min(Math.max(throughIndex, -1), frames.length - 1)
  if (end < 0) return []

  const events = new Map<number, TacticalEventPoint>()
  const nativeEvents = new Map<number, RealtimeMomentumEvent>()
  for (let index = 0; index <= end; index += 1) {
    const frame = frames[index]
    const halfWidth = validPitchHalf(frame.halfPitchWidth)
    const halfLength = validPitchHalf(frame.halfPitchLength)
    if (!halfWidth || !halfLength) continue
    for (const item of frame.momentumEvents) {
      const existing = nativeEvents.get(item.sequenceIndex)
      if (
        existing &&
        (existing.tick !== item.tick ||
          existing.team !== item.team ||
          existing.playerSlot !== item.playerSlot)
      )
        continue
      nativeEvents.set(item.sequenceIndex, item)
      const metricId = nativeMomentumEventMetric(item.eventType)
      if (!metricId) continue
      const metricIds = nativeMomentumEventMetricIds(item, metricId)
      const rotateForDisplay = nativeMomentumEventNeedsDisplayRotation(item)
      const rawStartLateral = finiteCoordinate(
        item.trajectoryStartLateralPosition
      )
      const rawStartLongitudinal = finiteCoordinate(
        item.trajectoryStartLongitudinalPosition
      )
      const rawEndLateral = finiteCoordinate(item.trajectoryEndLateralPosition)
      const rawEndLongitudinal = finiteCoordinate(
        item.trajectoryEndLongitudinalPosition
      )
      const anchorLateral = rotateForDisplay
        ? -item.lateralPosition
        : item.lateralPosition
      const anchorLongitudinal = rotateForDisplay
        ? -item.longitudinalPosition
        : item.longitudinalPosition
      const trajectoryStartLateral =
        rawStartLateral == null
          ? undefined
          : rotateForDisplay
            ? -rawStartLateral
            : rawStartLateral
      const trajectoryStartLongitudinal =
        rawStartLongitudinal == null
          ? undefined
          : rotateForDisplay
            ? -rawStartLongitudinal
            : rawStartLongitudinal
      const endLateral =
        rawEndLateral == null
          ? undefined
          : rotateForDisplay
            ? -rawEndLateral
            : rawEndLateral
      const endLongitudinal =
        rawEndLongitudinal == null
          ? undefined
          : rotateForDisplay
            ? -rawEndLongitudinal
            : rawEndLongitudinal
      const trajectoryPoints = normalizeMomentumTrajectory(
        item,
        rotateForDisplay,
        halfWidth,
        halfLength
      )
      const displayTick = nativeMomentumEventDisplayTick(frame, item)
      events.set(item.sequenceIndex, {
        id: `${frame.matchId}-native-momentum-${item.sequenceIndex}`,
        metricId,
        metricIds,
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
          trajectoryStartLongitudinal == null
            ? undefined
            : normalize(trajectoryStartLongitudinal, -halfLength, halfLength),
        trajectoryStartY:
          trajectoryStartLateral == null
            ? undefined
            : normalize(trajectoryStartLateral, -halfWidth, halfWidth),
        trajectoryPoints,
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
      })
    }
  }

  attachAuxiliaryEventAnnotations(events, [...nativeEvents.values()])
  return [...events.values()].sort((left, right) => left.tick - right.tick)
}

function nativeMomentumEventNeedsDisplayRotation(
  item: RealtimeMomentumEvent
): boolean {
  const reverseDirection = (item.flags & 0x100) !== 0
  return item.team === "home" ? !reverseDirection : reverseDirection
}

function nativeMomentumEventDisplayTick(
  frame: RealtimeFrame,
  item: RealtimeMomentumEvent
): number {
  const reverseDirection = (item.flags & 0x100) !== 0
  const usesSecondPeriodDirection =
    item.team === "home" ? reverseDirection : !reverseDirection
  if (!usesSecondPeriodDirection || frame.period < 2)
    return Math.max(0, item.tick)

  // Native event ticks retain first-half stoppage time; displayTick removes it
  // once the second half starts. A replayed historical second-half event uses
  // the same stable engine/display delta as the current capture frame.
  const displayOffset = Math.max(0, frame.tick - frame.displayTick)
  return Math.max(0, item.tick - displayOffset)
}

function validPitchHalf(value: number): number | undefined {
  return Number.isFinite(value) && value > 0 ? value : undefined
}

function finiteCoordinate(
  value: number | null | undefined
): number | undefined {
  return value != null && Number.isFinite(value) ? value : undefined
}

function normalizeMomentumTrajectory(
  event: RealtimeMomentumEvent,
  rotateForDisplay: boolean,
  halfWidth: number,
  halfLength: number
): Array<{ x: number; y: number }> {
  let rawPoints = (event.trajectoryPoints ?? []).filter(
    (point) =>
      Number.isFinite(point.lateralPosition) &&
      Number.isFinite(point.longitudinalPosition)
  )
  if (rawPoints.length === 0) {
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
      rawPoints = [
        {
          lateralPosition: startLateral,
          longitudinalPosition: startLongitudinal,
        },
        { lateralPosition: endLateral, longitudinalPosition: endLongitudinal },
      ]
    }
  }
  return rawPoints.map((point) => {
    const lateral = rotateForDisplay
      ? -point.lateralPosition
      : point.lateralPosition
    const longitudinal = rotateForDisplay
      ? -point.longitudinalPosition
      : point.longitudinalPosition
    return {
      x: normalize(longitudinal, -halfLength, halfLength),
      y: normalize(lateral, -halfWidth, halfWidth),
    }
  })
}

function frameMinute(frame: RealtimeFrame): number {
  const clockTick = Number.isFinite(frame.displayTick)
    ? frame.displayTick
    : frame.tick
  return Math.floor(Math.max(0, clockTick) / 240)
}

function oppositeTeam(team: TeamSide): TeamSide {
  return team === "home" ? "away" : "home"
}

function appendXgPoint(
  points: readonly XgTimelinePoint[],
  point: XgTimelinePoint
): XgTimelinePoint[] {
  const next = points.filter((entry) => entry.minute < point.minute)
  next.push(point)
  return next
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

function toTeamStats(team: RealtimeTeam): TeamStats {
  return {
    ...team,
    hitWoodwork: team.hitWoodwork ?? 0,
    keyPasses: 0,
    dribbles: 0,
    assists: 0,
    xa: 0,
    keyTackles: 0,
    interceptions: team.interceptions ?? 0,
    clearances: team.clearances ?? 0,
    fouled: 0,
    defensiveFreeKicks: 0,
    attackingFreeKicks: 0,
    throwIns: team.throwIns ?? 0,
  }
}

const formationArrayCache = new WeakMap<
  readonly RealtimeFrame[],
  FormationSnapshot[]
>()
const formationSnapshotCache = new WeakMap<
  RealtimeFrame,
  {
    metadata?: RealtimeMatchMetadata | null
    allowLocalAssets: boolean
    snapshot: FormationSnapshot
  }
>()
export function formationSnapshotsAt(
  frames: readonly RealtimeFrame[],
  tick: number,
  metadataFor: (tick: number) => RealtimeMatchMetadata | null | undefined,
  allowLocalAssets = true
): FormationSnapshot[] {
  const result: FormationSnapshot[] = []
  for (const frame of frames) {
    if (frame.tick > tick) break
    const metadata = formationMetadata(frame, metadataFor(frame.tick))
    let cached = formationSnapshotCache.get(frame)
    if (
      !cached ||
      cached.metadata !== metadata ||
      cached.allowLocalAssets !== allowLocalAssets
    ) {
      const details = new Map(metadata?.players.map((p) => [p.slot, p]))
      cached = {
        metadata,
        allowLocalAssets,
        snapshot: {
          tick: frame.tick,
          minute: Math.floor(Math.max(0, frame.displayTick) / 240),
          players: frame.players.map((p) => {
            const assignments = playerFormation(
              frame.tactics,
              p,
              metadata && metadata.capturedTick <= frame.tick
                ? details.get(p.slot)
                : undefined
            )
            return {
              ...toPlayer(
                p,
                details.get(p.slot),
                metadata?.matchDate,
                allowLocalAssets
              ),
              inPossession: assignments.inPossession,
              outOfPossession: assignments.outOfPossession,
            }
          }),
        },
      }
      if (frame.tactics === undefined)
        cached.snapshot.players = repairLegacyFormation(cached.snapshot.players)
      formationSnapshotCache.set(frame, cached)
    }
    result.push(cached.snapshot)
  }
  const previous = formationArrayCache.get(frames)
  if (
    previous?.length === result.length &&
    result.every((snapshot, index) => snapshot === previous[index])
  )
    return previous
  formationArrayCache.set(frames, result)
  return result
}

function toPlayer(
  player: RealtimePlayer,
  metadata?: RealtimePlayerMetadata,
  matchDate?: string,
  allowLocalAssets = true,
  resolveRatingContribution?: () => RatingContribution | undefined
): MatchPlayer {
  if (
    metadata &&
    (metadata.team !== player.team || metadata.playerId !== player.playerId)
  )
    metadata = undefined
  const packedStats =
    player.archiveRatingInputs?.statsPacked ??
    (player.ratingInputs
      ? Uint8Array.from(atob(player.ratingInputs.statsPacked), (byte) =>
          byte.charCodeAt(0)
        )
      : undefined)
  const uid = metadata?.uid
  return {
    id: uid ?? player.playerId,
    uid,
    name:
      metadata?.shirtName ||
      metadata?.commonName ||
      metadata?.displayName ||
      `Player ${player.playerId}`,
    fullName:
      `${metadata?.firstName ?? ""} ${metadata?.secondName ?? ""}`.trim() ||
      metadata?.displayName,
    portraitPath: metadata?.portraitPath,
    portraitUrl:
      allowLocalAssets && uid != null
        ? graphicsAssetUrl("person", uid, "portrait")
        : archivedAssetUrl(metadata?.portraitPath),
    team: player.team,
    shirtNumber: metadata?.shirtNumber,
    squadNumber: metadata?.squadNumber,
    shirtName: metadata?.shirtName,
    position: metadata?.position,
    positionFamiliarities: metadata?.positionFamiliarities,
    inPossession: metadata?.inPossession,
    outOfPossession: metadata?.outOfPossession,
    rating: player.rating > 0 ? player.rating : undefined,
    ratingContribution: player.ratingContribution,
    resolveRatingContribution,
    age: calculateAge(metadata?.profile?.dateOfBirth, matchDate),
    isStarter: !player.isSubstitute,
    isOnPitch: player.isOnPitch,
    coordinate: {
      rawX: player.x,
      rawY: player.y,
      displayX: normalize(player.x, -55, 55),
      displayY: normalize(player.y, -75, 75),
    },
    status: {
      subbedOnMinute: player.subbedOnMinute || undefined,
      subbedOffMinute: player.subbedOffMinute || undefined,
      penalties: player.penalties || undefined,
      ownGoals: player.ownGoals || undefined,
    },
    profile: metadata?.profile,
    attributes: metadata?.attributes,
    stats: {
      npxg: player.npxg,
      xgFaced: player.xgFaced,
      xgOnTargetFaced: player.xgOnTargetFaced,
      longShots: player.longShots,
      halfChances: player.halfChances,
      shortPassesAttempted: player.shortPassesAttempted,
      shortPassesCompleted: player.shortPassesCompleted,
      mediumPassesAttempted: player.mediumPassesAttempted,
      mediumPassesCompleted: player.mediumPassesCompleted,
      longPassesAttempted: player.longPassesAttempted,
      longPassesCompleted: player.longPassesCompleted,
      switchesAttempted: player.switchesAttempted,
      switchesCompleted: player.switchesCompleted,
      keyHeaders: player.keyHeaders,
      blocksAllTypes: player.blocksAllTypes,
      directFreeKickGoals: player.directFreeKickGoals,
      flaggedClearances: player.flaggedClearances,
      goalsOutsideBox: player.goalsOutsideBox,
      freeKickShots: player.freeKickShots,
      openPlayXa: packedStats
        ? new DataView(
            packedStats.buffer,
            packedStats.byteOffset,
            packedStats.byteLength
          ).getFloat32(0, true)
        : undefined,
      penaltyAttempts: packedStats?.[4],
      blocks: packedStats?.[5],
      penaltiesFaced: packedStats?.[6],
      penaltiesSaved: packedStats?.[7],
      yellowCards: packedStats?.[9],
      redCards: packedStats?.[10],
      openPlayKeyPasses: packedStats?.[11],
      errorsLeadingToGoal: packedStats?.[12],
      possessionWon: packedStats?.[15],
      highCrossesAttempted: packedStats?.[16],
      lowCrossesAttempted: packedStats?.[17],
      highCrossesCompleted: packedStats?.[18],
      lowCrossesCompleted: packedStats?.[19],
      goalsConceded: packedStats?.[20],
      chancesCreated: packedStats?.[8],
      offsides: packedStats?.[21],
      headersLost: packedStats?.[22],
      possessionLost: packedStats?.[23],
      pressesAttempted: packedStats?.[24],
      pressesWon: packedStats?.[25],
      shotsOutsideBox: packedStats?.[34],
      sprints: packedStats?.[35],
      progressivePasses: player.progressivePasses,
      goals: player.goals,
      assists: player.assists,
      penalties: player.penalties,
      ownGoals: player.ownGoals,
      xg: player.xg,
      xa: player.xa,
      shots: player.shots,
      shotsOnTarget: player.shotsOnTarget,
      blockedShots: player.blockedShots,
      clearCutChances: player.clearCutChances,
      hitWoodwork: player.hitWoodwork,
      dribbles: player.dribbles,
      fouls: player.fouls,
      fouled: player.fouled,
      crosses: player.crosses,
      crossesCompleted: player.crossesCompleted,
      passes: player.passes,
      passesCompleted: player.passesCompleted,
      keyPasses: player.keyPasses,
      tacklesAttempted: player.tacklesAttempted,
      tacklesWon: player.tacklesWon,
      keyTackles: player.keyTackles,
      aerials: player.aerials,
      aerialsWon: player.aerialsWon,
      interceptions: player.interceptions,
      throwIns: player.throwIns,
      corners: player.corners,
      defensiveFreeKicks: player.defensiveFreeKicks,
      attackingFreeKicks: player.attackingFreeKicks,
      clearances: player.clearances,
      shotsFaced: player.shotsFaced,
      savesHeld: player.savesHeld,
      savesParried: player.savesParried,
      savesTipped: player.savesTipped,
      distanceM: player.distanceM,
      overallPhysicalCondition: player.overallPhysicalCondition,
      matchSharpness: player.matchSharpness,
      morale: player.morale ?? undefined,
    },
  }
}

function calculateAge(
  dateOfBirth?: string,
  referenceDate?: string
): number | undefined {
  const birth = parseIsoDate(dateOfBirth)
  const reference = parseIsoDate(referenceDate) ?? new Date()
  if (!birth || birth > reference) return undefined
  let age = reference.getUTCFullYear() - birth.getUTCFullYear()
  if (
    reference.getUTCMonth() < birth.getUTCMonth() ||
    (reference.getUTCMonth() === birth.getUTCMonth() &&
      reference.getUTCDate() < birth.getUTCDate())
  ) {
    age -= 1
  }
  return age >= 0 && age <= 120 ? age : undefined
}

function parseIsoDate(value?: string): Date | undefined {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined
  const date = new Date(`${value}T00:00:00Z`)
  return Number.isNaN(date.getTime()) ? undefined : date
}

export function graphicsAssetUrl(
  entityType: string,
  uid: number,
  imageType: string
): string {
  return `${loadBackendUrl()}/api/assets/${encodeURIComponent(entityType)}/${uid}/${encodeURIComponent(imageType)}`
}

export function archivedAssetUrl(path: string | undefined) {
  if (!path) return undefined
  try {
    const url = new URL(path)
    return url.protocol === "https:" && url.hostname === "img.osnsyc.top"
      ? url.toString()
      : undefined
  } catch {
    return undefined
  }
}

function normalize(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return 50
  return Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100))
}
