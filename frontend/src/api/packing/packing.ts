import { isCompletedPassOrCross, THROW_IN_FLAG } from "@/api/momentumEventSemantics"
import { playingPeriod } from "@/api/matchPeriod"
import { playerKey, reliablePlayerId } from "@/api/possession/buildPossessions"
import { periodMode } from "@/api/possession/possessionRules"
import type {
  RealtimeFrame,
  RealtimePlayer,
  RealtimeMatchMetadata,
  RealtimeMomentumEvent,
  RealtimeMomentumEventUpdate,
} from "@/api/realtimeMatch"
import type { TeamSide } from "@/types/match"
import {
  controlledPlayer,
  hasTrackedBall,
  measureCarry,
  measurePass,
  type PackingAction,
  type TrackingSample,
} from "./geometry"

export type PackingStats = {
  packing: number
  packingPass: number
  packingCarry: number
  packingActions: number
  packingDefenders: number
  packingReceiving: number
}
export type PackingMetric = keyof PackingStats
export type PackingTotals = Omit<PackingStats, "packingReceiving"> & {
  completed: number
  measured: number
  carries: number
}
export const teamPackingKeys = [
  "packing",
  "packingPass",
  "packingCarry",
  "packingActions",
  "packingDefenders",
] as const satisfies readonly PackingMetric[]
export type TeamPackingKey = (typeof teamPackingKeys)[number]
export function teamPackingValue(
  totals: PackingTotals | undefined,
  key: TeamPackingKey
) {
  if (!totals || !(totals.measured || totals.carries)) return undefined
  if (key === "packingPass" && !totals.measured) return undefined
  if (key === "packingCarry" && !totals.carries) return undefined
  return totals[key]
}

export type PackingSnapshot = {
  teams: Record<TeamSide, Readonly<PackingTotals>>
  byPlayer: ReadonlyMap<string, Readonly<PackingStats>>
  actions: readonly PackingAction[]
}

type Carry = {
  start: TrackingSample
  end: TrackingSample
  player: RealtimePlayer
}
// Pass keys are native sequence indices. Negative keys identify separate holder runs.
export type PackingChange = {
  id: number
  team?: TeamSide
  action?: PackingAction
}
const noChanges: readonly PackingChange[] = []
const historyLength = 512
type TrackerState = {
  frames: (TrackingSample | undefined)[]
  pending: Map<number, RealtimeMomentumEvent>
  latest: Map<number, RealtimeMomentumEventUpdate>
  carry?: Carry
  period: number
  mode: ReturnType<typeof periodMode>
}

function samePass(a: RealtimeMomentumEvent, b: RealtimeMomentumEvent) {
  return (
    isCompletedPassOrCross(a.eventType) &&
    !(a.flags & THROW_IN_FLAG) &&
    a.team === b.team &&
    a.playerId === b.playerId &&
    a.receiverPlayerId === b.receiverPlayerId &&
    a.tick === b.tick &&
    a.completionTick === b.completionTick &&
    (a.trajectoryPoints?.length === 1) === (b.trajectoryPoints?.length === 1) &&
    a.trajectoryStartLateralPosition === b.trajectoryStartLateralPosition &&
    a.trajectoryStartLongitudinalPosition ===
      b.trajectoryStartLongitudinalPosition &&
    a.trajectoryEndLateralPosition === b.trajectoryEndLateralPosition &&
    a.trajectoryEndLongitudinalPosition === b.trajectoryEndLongitudinalPosition
  )
}

// Used once during replay preprocessing, or incrementally on sealed live frames.
// Keep 128s of frame references for delayed events. Never copy the player arrays.
export class PackingTracker {
  private frames: TrackerState["frames"] = new Array(historyLength)
  private pending = new Map<number, RealtimeMomentumEvent>()
  private latest = new Map<number, RealtimeMomentumEventUpdate>()
  private carry?: Carry
  private period = 1
  private mode: TrackerState["mode"] = "playing"
  private changes?: PackingChange[]
  private at = (tick: number) => {
    const sample = this.frames[tick % historyLength]
    return sample?.frame.tick === tick ? sample : undefined
  }

  append(
    frame: RealtimeFrame,
    updates: readonly RealtimeMomentumEventUpdate[],
    metadata?: RealtimeMatchMetadata | null
  ) {
    this.period = playingPeriod(frame, this.period)
    this.mode = periodMode(frame.matchPeriod, this.mode)
    const { tick } = frame
    const holder =
      frame.ballHolderPlayerId ||
      frame.players.find((p) => p.isBallHolder)?.playerId
    const sample = this.mode === "playing" && frame.halfPitchLength > 0
      ? {
          frame,
          metadata,
          period: this.period,
          x: frame.ballXCentimeters / 100,
          y: frame.ballYCentimeters / 100,
        }
      : undefined
    this.frames[tick % historyLength] = sample
    const carrySample = hasTrackedBall(sample) ? sample : undefined
    const player =
      carrySample && holder && reliablePlayerId(holder)
        ? controlledPlayer(carrySample, holder)
        : undefined
    const carry = this.carry
    if (carry) {
      const gap = tick - carry.end.frame.tick
      // Bridge one unassigned sample between touches, never a missing frame.
      if (
        !carrySample ||
        this.period !== carry.start.period ||
        gap < 1 ||
        gap > 2 ||
        (gap === 2 && (!player || !hasTrackedBall(this.at(tick - 1)))) ||
        (holder != null &&
          (!player ||
            player.playerId !== carry.player.playerId ||
            player.team !== carry.player.team))
      ) {
        const change = this.finishCarry(carry)
        if (change) this.add(change)
        this.carry = undefined
      }
    }
    if (carrySample && player)
      this.carry = {
        start: this.carry?.start ?? carrySample,
        end: carrySample,
        player: this.carry?.player ?? player,
      }
    if (!frame.missingMomentumSequences)
      for (const update of updates) this.revise(update, tick)
    if (this.pending.size)
      for (const [id, event] of this.pending) {
        if (tick >= event.completionTick) {
          this.pending.delete(id)
          this.add(this.pass(event))
        }
      }
    const changes = this.changes ?? noChanges
    this.changes = undefined
    return changes
  }

  private add(change: PackingChange) {
    this.changes ??= []
    this.changes.push(change)
  }

  private revise(update: RealtimeMomentumEventUpdate, now: number) {
    const { event, sequenceIndex: id } = update
    if (id !== event.sequenceIndex || !Number.isSafeInteger(id) || id < 0)
      return
    const old = this.latest.get(id)
    if (old && old.revision >= update.revision) return
    this.latest.set(id, update)
    const { team, playerId, receiverPlayerId, completionTick, tick } = event
    const eligible =
      isCompletedPassOrCross(event.eventType) &&
      !(event.flags & THROW_IN_FLAG) &&
      reliablePlayerId(playerId) &&
      reliablePlayerId(receiverPlayerId) &&
      playerId !== receiverPlayerId
    // Key pass and assist flags often arrive later. Preserve the measurement.
    if (eligible && old && samePass(old.event, event)) return
    this.pending.delete(id)
    if (old && isCompletedPassOrCross(old.event.eventType)) this.add({ id })
    if (!eligible) return
    if (
      !Number.isSafeInteger(tick) ||
      !Number.isSafeInteger(completionTick) ||
      tick < 0 ||
      completionTick <= tick ||
      completionTick - tick >= historyLength ||
      tick > now
    ) {
      this.add({ id, team })
    } else if (now < completionTick) this.pending.set(id, event)
    else this.add(this.pass(event))
  }

  private pass(event: RealtimeMomentumEvent): PackingChange {
    return {
      id: event.sequenceIndex,
      team: event.team,
      action: measurePass(event, this.at),
    }
  }

  private finishCarry(carry: Carry): PackingChange | undefined {
    const action = measureCarry(carry.start, carry.end, carry.player)
    if (action) return { id: -action.startTick - 1, team: action.team, action }
  }

  finalChanges() {
    const changes = Array.from(this.pending.values(), (event) =>
      this.pass(event)
    )
    const last = this.carry && this.finishCarry(this.carry)
    if (last) changes.push(last)
    return changes
  }

  exportState(): TrackerState {
    return {
      frames: this.frames.slice(),
      pending: new Map(this.pending),
      latest: new Map(this.latest),
      carry: this.carry,
      period: this.period,
      mode: this.mode,
    }
  }
  restoreState(state: TrackerState) {
    this.frames = state.frames.slice()
    this.pending = new Map(state.pending)
    this.latest = new Map(state.latest)
    this.carry = state.carry
    this.period = state.period
    this.mode = state.mode
  }
}

const empty = () => ({
  packing: 0,
  packingPass: 0,
  packingCarry: 0,
  packingActions: 0,
  packingDefenders: 0,
})
const totals = (): PackingTotals => ({
  ...empty(),
  completed: 0,
  measured: 0,
  carries: 0,
})

// Apply a sparse journal of measurements. Superseded observations are subtracted
// before replacement. Published rows remain immutable during playback and seeks.
export class PackingHistory {
  private entries = new Map<number, PackingChange>()
  private actions = new Map<number, PackingAction>()
  private teams = { home: totals(), away: totals() }
  private players = new Map<string, PackingStats>()
  private output?: PackingSnapshot

  apply(changes: readonly PackingChange[]) {
    if (!changes.length) return
    for (const change of changes) {
      const { id, team, action } = change
      const previous = this.entries.get(id)
      if (previous) {
        this.adjust(previous, -1)
        this.entries.delete(id)
        this.actions.delete(id)
      }
      if (team) {
        this.entries.set(id, change)
        this.adjust(change, 1)
        if (action?.bypassed.length) this.actions.set(id, action)
      }
    }
    this.output = undefined
  }

  private adjust({ team, action, id }: PackingChange, sign: number) {
    if (!team) return
    const total = this.teams[team]
    if (id >= 0) {
      total.completed += sign
      if (action) total.measured += sign
    } else total.carries += sign
    if (!action?.bypassed.length) return
    const count = action.bypassed.length * sign
    const key = playerKey(team, action.playerId)
    const player = {
      ...(this.players.get(key) ?? { ...empty(), packingReceiving: 0 }),
    }
    for (const row of [total, player]) {
      row.packing += count
      row.packingActions += sign
      row.packingDefenders += action.defenders.length * sign
      if (action.receiverId == null) row.packingCarry += count
      else row.packingPass += count
    }
    this.setPlayer(key, player)
    if (action.receiverId != null) {
      const receivingKey = playerKey(team, action.receiverId)
      const receiver = {
        ...(this.players.get(receivingKey) ?? {
          ...empty(),
          packingReceiving: 0,
        }),
      }
      receiver.packingReceiving += count
      this.setPlayer(receivingKey, receiver)
    }
  }

  private setPlayer(key: string, row: PackingStats) {
    if (!row.packing && !row.packingReceiving) this.players.delete(key)
    else this.players.set(key, row)
  }

  snapshot(): PackingSnapshot {
    return (this.output ??= {
      teams: { home: { ...this.teams.home }, away: { ...this.teams.away } },
      byPlayer: new Map(this.players),
      actions: [...this.actions.values()],
    })
  }

  exportState() {
    return [...this.entries.values()]
  }
}
