import {
  FormationTimeline,
  playerFormation,
  repairLegacyFormation,
  formationMetadata,
} from "@/components/formation/formationProjection"
import { connectV1, LiveTail } from "./liveClient"
import { playingPeriod } from "./matchPeriod"
import type { V1Client } from "./v1Client"
import type { LiveMotionSource } from "@/api/liveMotionSource"
import { startTransition, useEffect, useRef, useState } from "react"

import {
  attachAuxiliaryEventAnnotations,
  nativeMomentumEventAnnotations,
  nativeMomentumEventMetric,
  nativeMomentumEventMetricIds,
} from "@/api/momentumEventSemantics"
import { HistoricalDerivations } from "@/api/replay/replayDerivations"
import { reuseMatchSnapshot } from "@/lib/matchSnapshotReuse"
import { cachedTacticalSnapshot } from "@/components/formation/tactics"
import {
  calculateRatingContribution,
  decodeArchiveRatingInputs,
  decodeRealtimeRatingInputs,
  decodeLiveRatingInputs,
  defaultRatingWeightConfiguration,
  type RatingWeightConfiguration,
} from "@/lib/ratingCalculator"
import {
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
  PlayerAttributeRanges,
  PlayerProfile,
  PlayerPositionFamiliarities,
  TeamSide,
  TeamStats,
  TacticalEventPoint,
  XgShotPoint,
  XgTimelinePoint,
} from "@/types/match"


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
  goals: number
  assists: number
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
  period?: number
  matchPeriod?: number | null
  executedStage?: number | null
  playingPeriod?: number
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
  missingMomentumSequences?: boolean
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
  attributeRanges?: PlayerAttributeRanges
  transferValueText?: string
  weeklyWageText?: string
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

export function useRealtimeMatch(
  enabled = true,
  backendUrl = defaultBackendUrl,
  motionSource?: LiveMotionSource,
  v1?: V1Client,
  ratingConfiguration = defaultRatingWeightConfiguration
): MatchSnapshot | null {
  const [match, setMatch] = useState<{ value: MatchSnapshot; backendUrl: string; v1?: V1Client } | null>(null)
  const metadata = useRef<RealtimeMatchMetadata | null>(null)
  const enabledRef = useRef(enabled)
  const ratingConfigurationRef = useRef(ratingConfiguration)
  const republishForWeights = useRef<() => void>(undefined)

  useEffect(() => {
    ratingConfigurationRef.current = ratingConfiguration
    republishForWeights.current?.()
  }, [ratingConfiguration])
  useEffect(() => {
    enabledRef.current = enabled
  }, [enabled])

  useEffect(() => {
    // Do not even create the localhost WebSocket or issue an API request until
    // the caller explicitly enables live connectivity.
    motionSource?.reset()
    motionSource?.resetMovement()
    if (!enabled || !v1) return

    let disposed = false
    let historyRatingInputs = new Map<number, ArchiveRatingInputs>()
    const liveRatingContributions = new RatingContributionResolverCache()
    let historyMatchId = ""
    let historyLastTick = -1
    let historyLastSequence = -1
    let isFullTime = false
    let reportDataReady = false
    let formations = new FormationTimeline()
    let publishedSnapshot: MatchSnapshot | undefined
    let derived = new HistoricalDerivations()
    let historical = derived.snapshot(0)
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
          ratingConfigurationRef.current,
          undefined,
          liveRatingContributions
        )
        publishedSnapshot = {
          ...publishedSnapshot,
          xt: historical.xt,
          packing: historical.packing,
          possessions: historical.possessions,
          momentumPeriods: historical.momentumPeriods,
          pressureStats: historical.pressureStats,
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
      formations = new FormationTimeline()
      historyRatingInputs = new Map()
      liveRatingContributions.clear()
      publishedSnapshot = undefined
      derived = new HistoricalDerivations()
      historical = derived.snapshot(0)
      if (metadata.current?.matchId !== matchId) metadata.current = null
    }

    let tail = new LiveTail()
    metadata.current = null
    let current: RealtimeFrame | undefined
    republishForWeights.current = () => {
      if (current) publish(current, false)
    }
    const hydrate = (raw: RealtimeFrame) =>
      hydrateRealtimeRatingFrame(hydratePitchDimensions(raw, metadata.current), historyRatingInputs)
    const commitHistory = (frames: RealtimeFrame[]) => {
      if (!frames.length) return
      for (const frame of frames) {
        formations.append(frame, metadata.current)
        derived.appendFrame(frame, undefined, metadata.current)
      }
      motionSource?.ingestMovementFrames(frames)
    }
    const stop = connectV1(v1, {
      reset(matchId) {
        resetFor(matchId, true)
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
          source: {
            tick: number; displayTick: number; captureSequence: string; period?: number
            matchPeriod?: number | null; executedStage?: number | null
          }
          ballPosition?: { x: number; y: number; z: number }
          players: { playerId: string; position?: { x: number; y: number }; isOnPitch: boolean;
            isBallHolder: boolean; movement?: { speedMetersPerSecond: number; angleDegrees: number } }[]
        }
        const ball = sample.ballPosition
        const byId = new Map(sample.players.map(p => [Number(p.playerId), p]))
        // Keep the display fallback, but never treat a held position as a new observation.
        const missingPositions = new Set<number>()
        const previousPeriod = playingPeriod(current)
        current = {
          ...current, tick: sample.source.tick, displayTick: sample.source.displayTick, period: sample.source.period,
          matchPeriod: sample.source.matchPeriod, executedStage: sample.source.executedStage,
          playingPeriod: playingPeriod(sample.source, previousPeriod),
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
            if (!next?.position) missingPositions.add(player.playerId)
            return next ? {
              ...player, isOnPitch: next.isOnPitch, isBallHolder: next.isBallHolder,
              x: next.position?.x ?? player.x, y: next.position?.y ?? player.y,
              speedCentimetersPerSecond: next.movement ? next.movement.speedMetersPerSecond * 100 : undefined,
              angleDegrees: next.movement?.angleDegrees,
            } : player
          }),
        }
        motionSource?.publish(current, true, performance.now(), missingPositions)
        publish(current, false)
      },
      page(batch) {
        const { sealed, latest } = tail.push(batch, hydrate)
        commitHistory(sealed)
        const lastSealed = sealed.at(-1)
        if (lastSealed) historical = derived.snapshot(lastSealed.tick, isFullTime)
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
          derived.finishPacking()
          if (current) historical = derived.snapshot(current.tick, true)
          reportDataReady = metadata.current?.matchId === current?.matchId
          motionSource?.setStatus("ended")
        }
        if (current) publish(current, true)
      },
    })
    return () => {
      disposed = true
      republishForWeights.current = undefined
      stop()
      motionSource?.reset()
      motionSource?.resetMovement()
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
  const ratingModel = frameRatingModel(frame)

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
    period: playingPeriod(frame, previous?.matchId === frame.matchId && previous.clock.elapsedTick <= frame.tick ? previous.period : undefined),
    matchPeriod: frame.matchPeriod,
    executedStage: frame.executedStage,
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
              ratingModel,
              ratingConfiguration,
              frame.tick
            ))
      const resolveRatingContribution = ratingResolverCache?.resolverFor(
        player,
        ratingModel,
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
  if (!next.players.length && metadata?.players.length) {
    next.players = metadata.players.map((player) => ({
      ...toPlayerProfile(player.playerId, player.team, player, metadata.matchDate, allowLocalAssets),
      isOnPitch: false,
      stats: {},
    }))
  } else if (frame.tactics === undefined) {
    next.players = repairLegacyFormation(next.players)
  }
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
  const ratingModel = frameRatingModel(frame)
  return frame.players.map((player) =>
    calculatePlayerRatingContribution(player, ratingModel, ratingConfiguration, frame.tick)
  )
}

function frameRatingModel(frame: RealtimeFrame): RealtimeRatingModel | undefined {
  const model = frame.ratingModel
  if (!model || frame.matchPeriod === undefined) return model
  const matchPhase = frame.matchPeriod ?? 255
  return model.matchPhase === matchPhase ? model : { ...model, matchPhase }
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
  if (!usesSecondPeriodDirection || playingPeriod(frame) < 2)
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

function toPlayerProfile(
  playerId: number,
  team: TeamSide,
  metadata: RealtimePlayerMetadata | undefined,
  matchDate: string | undefined,
  allowLocalAssets = true,
) {
  const uid = metadata?.uid
  return {
    id: uid ?? playerId,
    uid,
    name:
      metadata?.shirtName ||
      metadata?.commonName ||
      metadata?.displayName ||
      `Player ${playerId}`,
    fullName:
      `${metadata?.firstName ?? ""} ${metadata?.secondName ?? ""}`.trim() ||
      metadata?.displayName,
    portraitPath: metadata?.portraitPath,
    portraitUrl:
      allowLocalAssets && uid != null
        ? graphicsAssetUrl("person", uid, "portrait")
        : archivedAssetUrl(metadata?.portraitPath),
    team,
    shirtNumber: metadata?.shirtNumber,
    squadNumber: metadata?.squadNumber,
    shirtName: metadata?.shirtName,
    position: metadata?.position,
    positionFamiliarities: metadata?.positionFamiliarities,
    inPossession: metadata?.inPossession,
    outOfPossession: metadata?.outOfPossession,
    age: calculateAge(metadata?.profile?.dateOfBirth, matchDate),
    profile: metadata?.profile,
    attributes: metadata?.attributes,
    attributeRanges: metadata?.attributeRanges,
    transferValueText: metadata?.transferValueText,
    weeklyWageText: metadata?.weeklyWageText,
  }
}

function toPlayer(
  player: RealtimePlayer,
  metadata?: RealtimePlayerMetadata,
  matchDate?: string,
  allowLocalAssets = true,
  resolveRatingContribution?: () => RatingContribution | undefined
): MatchPlayer {
  if (metadata && (metadata.team !== player.team || metadata.playerId !== player.playerId))
    metadata = undefined
  const packedStats =
    player.archiveRatingInputs?.statsPacked ??
    (player.ratingInputs
      ? Uint8Array.from(atob(player.ratingInputs.statsPacked), (byte) =>
          byte.charCodeAt(0)
        )
      : undefined)
  return {
    ...toPlayerProfile(player.playerId, player.team, metadata, matchDate, allowLocalAssets),
    rating: player.rating > 0 ? player.rating : undefined,
    ratingContribution: player.ratingContribution,
    resolveRatingContribution,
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
      subbedOnTick: player.subbedOnTick != null && player.subbedOnTick > 0 ? player.subbedOnTick : undefined,
      leftPitchTick: player.leftPitchTick != null && player.leftPitchTick > 0 ? player.leftPitchTick : undefined,
      sentOffMinute: player.sentOffMinute || undefined,
      penalties: player.penalties || undefined,
      ownGoals: player.ownGoals || undefined,
    },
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
  return `${loadBackendUrl()}/api/v1/assets/${encodeURIComponent(entityType)}/${uid}/${encodeURIComponent(imageType)}`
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
