import type {
  RealtimeFrame,
  RealtimePlayer,
} from "./realtimeMatch"
import { reliablePlayerId } from "./possession/buildPossessions"
import type { TeamSide } from "@/types/match"
import type { AttackDirection } from "@/api/matchPeriod"

export type TrackingPlayer = Pick<RealtimePlayer, "playerId" | "team" | "x" | "y"> & {
  isOnPitch?: boolean
  goalkeeper?: boolean
}

export type TrackingSample = {
  frame: Pick<RealtimeFrame, "tick" | "displayTick" | "halfPitchWidth" | "halfPitchLength" | "executedStage"> & {
    players: readonly TrackingPlayer[]
  }
  period: number
  homeAttackDirection?: AttackDirection
  x: number
  y: number
  holder?: number
  possessionTeam?: TeamSide
}

export type ControlledRun = {
  start: TrackingSample
  end: TrackingSample
  player: TrackingPlayer
  lastPlayer: TrackingPlayer
  plausible: boolean
}

export type CarryEvent = {
  team: TeamSide
  playerId: number
  startTick: number
  endTick: number
  displayTick: number
  period: number
  homeAttackDirection?: AttackDirection
  start: { x: number; y: number }
  end: { x: number; y: number }
  halfPitchWidth: number
  halfPitchLength: number
  distance: number
}

const carryMinimumMetres = 5
const holderSearchTicks = 1

function controlledPlayer(sample: TrackingSample, id?: number) {
  if (id == null || !reliablePlayerId(id)) return
  return sample.frame.players.find(
    (p) => p.playerId === id && p.team === sample.possessionTeam &&
      p.isOnPitch !== false && Number.isFinite(p.x) && Number.isFinite(p.y)
  )
}

// The general carry definition includes lateral and backward movement. Packing
// applies its own progression rule to the same underlying controlled runs.
export function carryEvent(run?: ControlledRun): CarryEvent | undefined {
  if (!run?.plausible) return
  const { player, start, end } = run
  const distance = Math.hypot(end.x - start.x, end.y - start.y)
  if (distance < carryMinimumMetres) return
  return {
    team: player.team,
    playerId: player.playerId,
    startTick: start.frame.tick,
    endTick: end.frame.tick,
    displayTick: start.frame.displayTick,
    period: start.period,
    homeAttackDirection: start.homeAttackDirection,
    start: { x: start.x, y: start.y },
    end: { x: end.x, y: end.y },
    halfPitchWidth: start.frame.halfPitchWidth,
    halfPitchLength: start.frame.halfPitchLength,
    distance,
  }
}

type HolderSample = { sample: TrackingSample; player?: TrackingPlayer }
export type CarryState = {
  active?: ControlledRun
  previous?: HolderSample
  pending: readonly HolderSample[]
}
const emptyState: CarryState = { pending: [] }
const noRuns: readonly ControlledRun[] = []

function plausibleMovement(previous: TrackingPlayer, next: TrackingPlayer, ticks: number) {
  return Math.hypot(next.x - previous.x, next.y - previous.y) <= 3 * ticks + 0.5
}

function interpolateMissingSample(left: TrackingSample, right: TrackingSample): TrackingSample {
  const neighbors = new Map(right.frame.players.map((player) => [player.playerId, player]))
  const players = left.frame.players.flatMap((player) => {
    const next = neighbors.get(player.playerId)
    if (next?.team !== player.team || player.isOnPitch === false || next.isOnPitch === false)
      return []
    return [{ ...player, x: (player.x + next.x) / 2, y: (player.y + next.y) / 2 }]
  })
  return {
    ...left,
    frame: {
      ...left.frame,
      tick: left.frame.tick + 1,
      displayTick: Math.round((left.frame.displayTick + right.frame.displayTick) / 2),
      players,
    },
    x: (left.x + right.x) / 2,
    y: (left.y + right.y) / 2,
    holder: undefined,
  }
}

// Wait for nearby observations only when CurrentBallHolder is missing.
// Keep raw holder evidence so a filled tick cannot seed another correction.
export class CarryTracker {
  private state = emptyState
  private readonly holderInFlight?: (sample: TrackingSample, playerId: number) => boolean
  constructor(holderInFlight?: (sample: TrackingSample, playerId: number) => boolean) {
    this.holderInFlight = holderInFlight
  }
  get active() {
    return this.state.active
  }
  append(observation?: TrackingSample, boundary?: { before?: boolean; after?: boolean }): readonly ControlledRun[] {
    const sample =
      observation?.frame.executedStage === 1 &&
      (observation.possessionTeam === "home" || observation.possessionTeam === "away") &&
      Number.isFinite(observation.x) && Number.isFinite(observation.y)
        ? observation
        : undefined
    const last = (this.state.pending.at(-1) ?? this.state.previous)?.sample
    let closed: ControlledRun[] | undefined
    const finish = (run: ControlledRun) => (closed ??= []).push(run)
    const gap = sample && last ? sample.frame.tick - last.frame.tick : undefined
    const sameControlPeriod = sample && last &&
      sample.period === last.period && sample.possessionTeam === last.possessionTeam
    const player = sample && this.playerAt(sample, sample.holder)
    const previousHolder = gap === 2 && last ? this.playerAt(last, last.holder) : undefined
    const canFillMissingFrame = !boundary?.before && sameControlPeriod && gap === 2 &&
      player != null && previousHolder?.playerId === player.playerId &&
      plausibleMovement(previousHolder, player, gap)
    if (last && (boundary?.before || !sameControlPeriod || (gap !== 1 && !canFillMissingFrame))) {
      this.close(finish)
    }
    if (sample) {
      const current = { sample, player }
      const pending = canFillMissingFrame
        ? [...this.state.pending, { sample: interpolateMissingSample(last, sample) }, current]
        : [...this.state.pending, current]
      this.state = { ...this.state, pending }
      this.drain(false, finish)
    }
    if (boundary?.after) this.close(finish)
    return closed ?? noRuns
  }

  private playerAt(sample: TrackingSample, id?: number) {
    if (id == null || this.holderInFlight?.(sample, id)) return
    return controlledPlayer(sample, id)
  }

  private close(finish: (run: ControlledRun) => void) {
    this.drain(true, finish)
    if (this.state.active) finish(this.state.active)
    this.state = emptyState
  }

  private drain(flush: boolean, close: (run: ControlledRun) => void) {
    while (this.state.pending.length) {
      const { active, previous, pending } = this.state
      const current = pending[0]
      const sample = current.sample
      let player = current.player
      if (sample.holder == null) {
        // The earlier raw observation wins ties. Stop searching as soon as a
        // nearer observation on either side resolves this tick.
        const nearest = previous?.player ?? pending[holderSearchTicks]?.player
        if (!flush && !nearest && pending.length <= holderSearchTicks)
          break
        player = this.playerAt(sample, nearest?.playerId)
      }
      let next: ControlledRun | undefined
      if (player && active?.player.playerId === player.playerId) {
        const dt = sample.frame.tick - active.end.frame.tick
        next = {
          ...active,
          end: sample,
          lastPlayer: player,
          plausible: active.plausible && plausibleMovement(active.lastPlayer, player, dt),
        }
      } else {
        if (active) close(active)
        if (player) next = { start: sample, end: sample, player, lastPlayer: player, plausible: true }
      }
      this.state = { active: next, previous: current, pending: pending.slice(1) }
    }
  }
  reset() {
    this.state = emptyState
  }
  exportState() {
    return this.state
  }
  restoreState(state: CarryState) {
    this.state = state
  }
}
