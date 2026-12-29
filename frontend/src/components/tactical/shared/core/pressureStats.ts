import { playingPeriod } from "@/api/matchPeriod"
import {
  nativeMomentumEventAnnotations,
  nativeMomentumEventMetric,
} from "@/api/momentumEventSemantics"
import { isSetPieceEvent } from "@/api/passMap"
import type { RealtimeFrame, RealtimeMomentumEvent, RealtimePlayer } from "@/api/realtimeMatch"
import type { TacticalEventPoint, TeamSide } from "@/types/match"
import { motionVelocity } from "./motionVelocity"
import type { TacticalMotionFrame, TacticalMotionPlayer } from "./types"

type Vector = { x: number; y: number }
type Trajectory = Pick<
  TacticalMotionPlayer,
  "positionMeters" | "velocity" | "displayOnlyVelocity"
>

export type ImpactConfig = Readonly<{
  radiusMeters: number
  horizonSec: number
}>
export const DEFAULT_IMPACT_CONFIG: ImpactConfig = {
  radiusMeters: 1.5,
  horizonSec: 3,
}
// Keep the one-second visual warning separate from the statistical cutoff.
export const WARNING_SEC = 1
export const PRESSURE_SEC = 0.5
export const LOOSE_SEC = 2

export type ImpactPair = { defenderId: number } & (
  | { state: "hit"; impactSec: number }
  | { state: "unknown" | "miss" | "beyond"; impactSec: null }
)

function validate(config: ImpactConfig) {
  if (
    !Number.isFinite(config.radiusMeters) ||
    config.radiusMeters <= 0 ||
    !Number.isFinite(config.horizonSec) ||
    config.horizonSec <= LOOSE_SEC
  )
    throw new RangeError("Invalid impact radius or prediction horizon")
}
function valid(v?: Vector): v is Vector {
  return !!v && Number.isFinite(v.x) && Number.isFinite(v.y)
}

/** First entry into the moving holder's radius, assuming constant velocities. */
export function timeToImpact(
  holder: Trajectory,
  defender: Trajectory & { playerId: number },
  config = DEFAULT_IMPACT_CONFIG
): ImpactPair {
  validate(config)
  const defenderId = defender.playerId
  const unknown = { defenderId, state: "unknown", impactSec: null } as const
  const miss = { defenderId, state: "miss", impactSec: null } as const
  const p = holder.positionMeters,
    q = defender.positionMeters
  if (!valid(p) || !valid(q)) return unknown
  const x = q.x - p.x,
    y = q.y - p.y
  const c = x * x + y * y - config.radiusMeters ** 2
  if (c <= 0) return { defenderId, state: "hit", impactSec: 0 }
  const u = holder.velocity,
    v = defender.velocity
  if (
    !valid(u) ||
    !valid(v) ||
    holder.displayOnlyVelocity ||
    defender.displayOnlyVelocity
  )
    return unknown
  const vx = v.x - u.x,
    vy = v.y - u.y
  const a = vx * vx + vy * vy,
    b = 2 * (x * vx + y * vy)
  if (a < 1e-8 || b >= 0) return miss
  const disc = b * b - 4 * a * c
  if (disc < -1e-10 * Math.max(1, b * b, 4 * a * c)) return miss
  // Rationalized smaller root avoids cancellation near the boundary.
  const t = (2 * c) / (-b + Math.sqrt(Math.max(0, disc)))
  if (!Number.isFinite(t)) return unknown
  return t <= config.horizonSec
    ? { defenderId, state: "hit", impactSec: t }
    : { defenderId, state: "beyond", impactSec: null }
}

function project(player: TacticalMotionPlayer, t: number) {
  return {
    x: player.positionMeters!.x + player.velocity!.x * t,
    y: player.positionMeters!.y + player.velocity!.y * t,
  }
}

/** All decisions come from a single observation, even between cursor ticks. */
export function frameImpact(
  display: TacticalMotionFrame,
  config = DEFAULT_IMPACT_CONFIG
) {
  const frame = display.sample ?? display
  const { observation, ballHolderPlayerId, players, tick } = frame
  if (observation?.executedStage !== 1 || !ballHolderPlayerId) return null
  const holder = players.find((p) => p.playerId === ballHolderPlayerId)
  if (!holder) return null
  const missing = observation.missingPositions ?? []
  const holderMissing = missing.some((p) => p.playerId === holder.playerId)
  const opponents = players.filter((p) => p.team !== holder.team)
  const defenders = new Map(opponents.map((p) => [p.playerId, p]))
  const ids = new Set(defenders.keys())
  for (const p of missing) if (p.team !== holder.team) ids.add(p.playerId)
  const pairs: ImpactPair[] = []
  for (const defenderId of ids) {
    if (pairs.length === 11) break
    const defender = defenders.get(defenderId)
    pairs.push(
      !defender ||
        holderMissing ||
        missing.some((p) => p.playerId === defenderId)
        ? { defenderId, state: "unknown", impactSec: null }
        : timeToImpact(holder, defender, config)
    )
  }
  pairs.sort(
    (a, b) =>
      (a.impactSec ?? config.horizonSec + 1) -
        (b.impactSec ?? config.horizonSec + 1) || a.defenderId - b.defenderId
  )
  const partial =
    !pairs.length ||
    ids.size > 11 ||
    defenders.size !== opponents.length ||
    pairs.some((p) => p.state === "unknown")
  const first = !partial && pairs[0].state === "hit" ? pairs[0] : null
  const t = first?.impactSec ?? null
  return {
    matchId: observation.matchId,
    period: observation.period,
    tick,
    holderId: holder.playerId,
    pairs,
    partial,
    state: partial
      ? ("unknown" as const)
      : first
        ? ("hit" as const)
        : ("clear" as const),
    defenderId: first?.defenderId ?? null,
    impactSec: t,
    nearCount: partial
      ? null
      : pairs.filter((p) => p.state === "hit" && p.impactSec < WARNING_SEC)
          .length,
    prediction:
      first && t != null && t > 0
        ? {
            holder: project(holder, t),
            defender: project(defenders.get(first.defenderId)!, t),
          }
        : null,
  }
}

export type FrameImpact = NonNullable<ReturnType<typeof frameImpact>>

type Player = Pick<RealtimePlayer, "playerId" | "team" | "x" | "y" | "speedCentimetersPerSecond" | "angleDegrees">
type ReleaseFrame = {
  tick: number
  matchId: string
  period: number
  holderId?: number
  ball?: Vector
  players: Player[]
}

// Event timestamps can describe the start of an action chain rather than the
// kick itself. Two seconds covers short chains without searching a new phase.
const RELEASE_WINDOW_TICKS = 8
const maxContactDistance = 2
const maxOriginDistance = 3
const minTravel = 0.35

function point(x?: number | null, y?: number | null): Vector | undefined {
  if (x != null && y != null && Number.isFinite(x) && Number.isFinite(y)) return { x, y }
}

function distance(a: Vector, b: Vector) {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

function passReleaseObservation(frame: RealtimeFrame): ReleaseFrame {
  return {
    tick: frame.tick,
    matchId: frame.matchId,
    period: playingPeriod(frame),
    holderId: frame.ballHolderPlayerId || undefined,
    ball: point(frame.ballXCentimeters / 100, frame.ballYCentimeters / 100),
    players: frame.players.filter((player) => player.isOnPitch).map(
      ({ playerId, team, x, y, speedCentimetersPerSecond, angleDegrees }) =>
        ({ playerId, team, x, y, speedCentimetersPerSecond, angleDegrees })
    ),
  }
}

/** Select the last observation at the kick, before the ball travels away. */
function calibratePassRelease(
  event: RealtimeMomentumEvent,
  frames: ReadonlyMap<number, ReleaseFrame>
) {
  const anchor = frames.get(event.tick)
  if (!anchor) return undefined
  const frameInPhase = (tick: number) => {
    const frame = frames.get(tick)
    return frame?.matchId === anchor.matchId && frame.period === anchor.period ? frame : undefined
  }
  let start = event.tick
  let end = event.tick
  while (start > event.tick - RELEASE_WINDOW_TICKS && frameInPhase(start - 1)) start--
  while (end < event.tick + RELEASE_WINDOW_TICKS + 1 && frameInPhase(end + 1)) end++

  const path = event.trajectoryPoints
    ?.map(({ lateralPosition, longitudinalPosition }) => point(lateralPosition, longitudinalPosition))
    .filter((position): position is Vector => position !== undefined)
  const eventPosition = point(event.lateralPosition, event.longitudinalPosition)
  const origin = point(event.trajectoryStartLateralPosition, event.trajectoryStartLongitudinalPosition) ??
    path?.[0] ?? eventPosition
  const destination = origin && (path?.find((position) => distance(position, origin) >= minTravel) ??
    point(event.trajectoryEndLateralPosition, event.trajectoryEndLongitudinalPosition))
  const direction = origin && destination && distance(origin, destination) >= minTravel
    ? { x: destination.x - origin.x, y: destination.y - origin.y }
    : undefined
  const directionLength = direction && Math.hypot(direction.x, direction.y)
  const annotations = nativeMomentumEventAnnotations(event)
  const blocked = annotations.includes("passBlocked") || annotations.includes("crossBlocked")
  let best: { frame: ReleaseFrame; score: number } | undefined

  if (origin && direction && directionLength) {
    for (let tick = start; tick <= Math.min(end - 1, event.tick + RELEASE_WINDOW_TICKS); tick++) {
      const frame = frames.get(tick)!
      const next = frames.get(tick + 1)!
      const passer = frame.players.find((player) => player.playerId === event.playerId && player.team === event.team)
      if (!passer || !frame.ball || !next.ball || (frame.holderId && frame.holderId !== event.playerId)) continue
      const ballToPasser = distance(frame.ball, passer)
      const ballToOrigin = distance(frame.ball, origin)
      if (!(ballToPasser <= maxContactDistance && ballToOrigin <= maxOriginDistance)) continue
      const x = next.ball.x - frame.ball.x
      const y = next.ball.y - frame.ball.y
      const travel = Math.hypot(x, y)
      if (travel < minTravel) continue
      const alignment = (x * direction.x + y * direction.y) / (travel * directionLength)
      const progress = ((next.ball.x - origin.x) * direction.x + (next.ball.y - origin.y) * direction.y) / directionLength
      const followsTrajectory = alignment >= 0.65 && progress >= minTravel
      // A block inside one sampling interval can send the ball away in a
      // different direction. Require a tight contact and a distinct speed jump.
      const previousBall = tick > start ? frames.get(tick - 1)?.ball : undefined
      const deflected = blocked && previousBall && ballToOrigin <= 0.9 && ballToPasser <= 0.9 &&
        travel >= 0.75 && travel - distance(previousBall, frame.ball) >= 0.5
      if (!followsTrajectory && !deflected) continue

      // Separate release from dribbling and an incoming ball continuing through
      // the pass origin. A receiver's first observed frame can follow immediately.
      const nextPasser = next.players.find((player) => player.playerId === event.playerId) ?? passer
      if (next.holderId === event.playerId || distance(next.ball, nextPasser) - ballToPasser < 0.25) continue
      const directionPenalty = followsTrajectory ? (1 - alignment) * 2 : 2
      const score = ballToOrigin + 0.65 * ballToPasser + directionPenalty +
        Math.abs(tick - event.tick) * 0.08 - (frame.holderId === event.playerId ? 0.6 : 0) -
        (next.holderId && next.holderId === event.receiverPlayerId ? 0.25 : 0)
      if (!best || score < best.score) best = { frame, score }
    }
  }

  if (best) return best.frame
  // Older events may lack a usable trajectory. Preserve exact or neighboring
  // possession evidence when it agrees with the spatial anchor.
  const fallbackTicks = anchor.holderId ? [event.tick] : [event.tick - 1, event.tick + 1]
  for (const tick of fallbackTicks) {
    if (tick < start || tick > end) continue
    const frame = frames.get(tick)!
    if (frame.holderId !== event.playerId) continue
    const passer = frame.players.find((player) => player.playerId === event.playerId && player.team === event.team)
    if (!passer || (origin && !(distance(origin, passer) <= maxOriginDistance))) continue
    return frame
  }
}

/** Evaluate the passer at the calibrated tick, even when no holder was captured. */
function classifyPassPressure(
  event: RealtimeMomentumEvent,
  frames: ReadonlyMap<number, ReleaseFrame>
) {
  const frame = calibratePassRelease(event, frames)
  if (!frame) return undefined
  const previous = frames.get(frame.tick - 1)
  const next = frames.get(frame.tick + 1)
  const neighbors = [previous, next].filter((neighbor): neighbor is ReleaseFrame =>
    neighbor?.matchId === frame.matchId && neighbor.period === frame.period
  )
  const trajectory = (player: Player) => {
    const speed = player.speedCentimetersPerSecond
    let velocity = motionVelocity(speed == null ? undefined : speed / 100, player.angleDegrees, frame, player)
    for (const neighbor of neighbors) {
      if (velocity) break
      velocity = motionVelocity(undefined, undefined, frame, player, neighbor,
        neighbor.players.find((other) => other.playerId === player.playerId && other.team === player.team))
    }
    return { playerId: player.playerId, positionMeters: point(player.y, player.x), velocity }
  }
  const passer = frame.players.find((player) => player.playerId === event.playerId && player.team === event.team)
  if (!passer) return undefined
  const holder = trajectory(passer)
  const defenders = frame.players.filter((player) => player.team !== event.team)
  if (!defenders.length || defenders.length > 11) return undefined
  let uncertain = false
  for (const defender of defenders) {
    const impact = timeToImpact(holder, trajectory(defender))
    if (impact.state === "hit" && impact.impactSec < PRESSURE_SEC) return true
    if (impact.state === "unknown") uncertain = true
  }
  return uncertain ? undefined : false
}

function newRow() {
  return { ordinary: { total: 0, pressed: 0, pressedComplete: 0, free: 0, freeComplete: 0 } }
}

export type PressureRow = ReturnType<typeof newRow>
type Pass = {
  event: RealtimeMomentumEvent
  completed: boolean
  readyTick: number
  tactical?: TacticalEventPoint
}
type CountedPass = Pass & { pressed: boolean | undefined }
type ClassifiedPass = CountedPass & { pressed: boolean; tactical: TacticalEventPoint }
function isPositionedPass(pass: CountedPass): pass is ClassifiedPass {
  return pass.pressed !== undefined && pass.tactical !== undefined
}

type Totals = {
  teams: Record<TeamSide, PressureRow>
  players: ReadonlyMap<number, PressureRow>
}
type ClassifiedPasses = {
  passPressure: ReadonlyMap<number, boolean>
  positionedPasses: readonly ClassifiedPass[]
}
export type PressureStats = (Totals & ClassifiedPasses & {
  periodStarts: ReadonlyMap<number, number>
}) | "empty"

type PressureStatsState = {
  totals: Totals
  playingFrames: Map<number, ReturnType<typeof passReleaseObservation>>
  passes: Map<number, CountedPass>
  pending: Map<number, Pass>
  awaitingRelease: Set<number>
  periodStarts: ReadonlyMap<number, number>
  period: number
}

function copyRow(row: PressureRow) {
  return { ordinary: { ...row.ordinary } }
}

/** Only confirmed history enters the accumulator, in capture-tick order. */
export class PressureStatsTracker {
  private teams = { home: newRow(), away: newRow() }
  private players = new Map<number, PressureRow>()
  private playingFrames = new Map<number, ReturnType<typeof passReleaseObservation>>()
  private passes = new Map<number, CountedPass>()
  private pending = new Map<number, Pass>()
  private awaitingRelease = new Set<number>()
  private periodStarts: ReadonlyMap<number, number> = new Map()
  private period = 0
  private classifiedPasses?: ClassifiedPasses
  private output?: PressureStats

  appendFrame(raw: RealtimeFrame) {
    const period = playingPeriod(raw, this.period)
    this.period = period
    if (!this.periodStarts.has(period)) {
      this.periodStarts = new Map(this.periodStarts).set(period, raw.tick)
      this.output = undefined
    }
    if (raw.executedStage === 1) {
      this.playingFrames.set(raw.tick, passReleaseObservation(raw))
    } else {
      this.playingFrames.delete(raw.tick)
    }

    for (const id of this.awaitingRelease) {
      const pass = this.passes.get(id)!
      const final = raw.tick >= pass.event.tick + RELEASE_WINDOW_TICKS + 1
      this.updateClassification(id, pass, final)
      if (final) this.awaitingRelease.delete(id)
    }
    for (const [id, pass] of this.pending) {
      if (pass.readyTick > raw.tick) continue
      this.pending.delete(id)
      this.countPass(id, pass, raw.tick)
    }
  }

  /** The history engine already rejects stale revisions. Replace the old count. */
  reviseEvent(id: number, event: RealtimeMomentumEvent, currentTick: number, tactical?: TacticalEventPoint) {
    const oldPass = this.passes.get(id)
    if (oldPass) {
      this.adjustPass(oldPass, -1)
      this.passes.delete(id)
    }
    this.pending.delete(id)
    this.awaitingRelease.delete(id)

    const metricId = nativeMomentumEventMetric(event.eventType)
    const completed = metricId === "passesCompleted" || metricId === "crossesCompleted"
    const incomplete = metricId === "passesIncomplete" || metricId === "crossesIncomplete"
    if ((!completed && !incomplete) || isSetPieceEvent({
      flags: event.flags,
      annotations: nativeMomentumEventAnnotations(event),
    })) return

    const pass = {
      event,
      completed,
      readyTick: Math.max(event.tick, event.completionTick || 0),
      tactical,
    }
    if (pass.readyTick > currentTick) this.pending.set(id, pass)
    else this.countPass(id, pass, currentTick)
  }

  finish() {
    for (const id of this.awaitingRelease) this.updateClassification(id, this.passes.get(id)!, true)
    this.awaitingRelease.clear()
    for (const [id, pass] of this.pending) this.countPass(id, pass, Infinity)
    this.pending.clear()
  }

  snapshot(): PressureStats {
    const { home, away } = this.teams
    return this.output ??= home.ordinary.total || away.ordinary.total
      ? { ...this.copyTotals(), ...this.classifiedPassesSnapshot(), periodStarts: this.periodStarts }
      : "empty"
  }

  private classifiedPassesSnapshot() {
    if (this.classifiedPasses) return this.classifiedPasses
    const passPressure = new Map<number, boolean>()
    const positionedPasses: ClassifiedPass[] = []
    for (const [id, pass] of this.passes) {
      if (pass.pressed === undefined) continue
      passPressure.set(id, pass.pressed)
      if (isPositionedPass(pass)) positionedPasses.push(pass)
    }
    return this.classifiedPasses = { passPressure, positionedPasses }
  }

  exportState(): PressureStatsState {
    return {
      totals: this.copyTotals(),
      playingFrames: new Map(this.playingFrames),
      passes: new Map(this.passes),
      pending: new Map(this.pending),
      awaitingRelease: new Set(this.awaitingRelease),
      periodStarts: this.periodStarts,
      period: this.period,
    }
  }

  restoreState(state: PressureStatsState) {
    this.teams = { home: copyRow(state.totals.teams.home), away: copyRow(state.totals.teams.away) }
    this.players = new Map([...state.totals.players].map(([id, row]) => [id, copyRow(row)]))
    this.playingFrames = new Map(state.playingFrames)
    this.passes = new Map(state.passes)
    this.pending = new Map(state.pending)
    this.awaitingRelease = new Set(state.awaitingRelease)
    this.periodStarts = state.periodStarts
    this.period = state.period
    this.classifiedPasses = undefined
    this.output = undefined
  }

  private copyTotals(): Totals {
    return {
      teams: { home: copyRow(this.teams.home), away: copyRow(this.teams.away) },
      players: new Map([...this.players].map(([id, row]) => [id, copyRow(row)])),
    }
  }

  private countPass(id: number, pass: Pass, currentTick: number) {
    const final = currentTick >= pass.event.tick + RELEASE_WINDOW_TICKS + 1
    const pressed = this.classify(pass, final)
    const counted = { ...pass, pressed }
    this.passes.set(id, counted)
    this.adjustPass(counted, 1)
    if (!final) this.awaitingRelease.add(id)
  }

  private classify(pass: Pass, final: boolean) {
    // Once the release window closes, use S if the archive cannot establish pressure.
    return classifyPassPressure(pass.event, this.playingFrames) ?? (final ? false : undefined)
  }

  private updateClassification(id: number, pass: CountedPass, final: boolean) {
    const pressed = this.classify(pass, final)
    if (pressed === pass.pressed) return
    this.adjustPass(pass, -1)
    const classified = { ...pass, pressed }
    this.passes.set(id, classified)
    this.adjustPass(classified, 1)
  }

  private adjustPass(pass: CountedPass, delta: 1 | -1) {
    if (pass.pressed !== undefined) this.classifiedPasses = undefined
    const { team, playerId } = pass.event
    const player = this.players.get(playerId) ?? newRow()
    for (const { ordinary } of [this.teams[team], player]) {
      ordinary.total += delta
      if (pass.pressed === true) {
        ordinary.pressed += delta
        if (pass.completed) ordinary.pressedComplete += delta
      } else if (pass.pressed === false) {
        ordinary.free += delta
        if (pass.completed) ordinary.freeComplete += delta
      }
    }
    if (player.ordinary.total) this.players.set(playerId, player)
    else this.players.delete(playerId)
    this.output = undefined
  }
}
