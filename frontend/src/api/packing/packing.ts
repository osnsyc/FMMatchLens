import { isCompletedPassOrCross, THROW_IN_FLAG } from "@/api/momentumEventSemantics"
import { playingPeriod } from "@/api/matchPeriod"
import { playerKey, reliablePlayerId } from "@/api/possession/buildPossessions"
import { periodMode } from "@/api/possession/possessionRules"
import type {
  RealtimeFrame,
  RealtimeMatchMetadata,
  RealtimeMomentumEventUpdate,
} from "@/api/realtimeMatch"
import type { TeamSide } from "@/types/match"
import {
  controlledPlayer,
  hasTrackedBall,
  measureCarry,
  measurePass,
  packingSample,
  type PackingAction,
  type PackingPass,
  type TrackingPlayer,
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
type PackingTotals = Omit<PackingStats, "packingReceiving"> & {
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
function teamPackingValue(totals: PackingTotals, key: TeamPackingKey) {
  if (!(totals.measured || totals.carries)) return undefined
  if (key === "packingPass" && !totals.measured) return undefined
  if (key === "packingCarry" && !totals.carries) return undefined
  return totals[key]
}

export type PackingSnapshot = {
  teams: Readonly<Record<TeamSide, Readonly<Record<TeamPackingKey, number | undefined>>>>
  byPlayer: ReadonlyMap<string, Readonly<PackingStats>>
}

type Carry = {
  start: TrackingSample
  end: TrackingSample
  player: TrackingPlayer
}
// Pass keys are native sequence indices. Negative keys identify separate holder runs.
export type PackingChange = {
  id: number
  action?: PackingAction
}
const noChanges: readonly PackingChange[] = []
const historyLength = 512
type PassRevision = PackingPass & { revision: number }
type TrackerState = {
  frames: (TrackingSample | undefined)[]
  pending: Map<number, PackingPass>
  latest: Map<number, number | PassRevision>
  carry?: Carry
  period: number
  mode: ReturnType<typeof periodMode>
}

function samePass(a: PackingPass, b: PackingPass) {
  return (
    a.team === b.team &&
    a.playerId === b.playerId &&
    a.receiverPlayerId === b.receiverPlayerId &&
    a.tick === b.tick &&
    a.completionTick === b.completionTick &&
    a.singlePoint === b.singlePoint &&
    a.trajectoryStartLateralPosition === b.trajectoryStartLateralPosition &&
    a.trajectoryStartLongitudinalPosition ===
      b.trajectoryStartLongitudinalPosition &&
    a.trajectoryEndLateralPosition === b.trajectoryEndLateralPosition &&
    a.trajectoryEndLongitudinalPosition === b.trajectoryEndLongitudinalPosition
  )
}

// Used once during replay preprocessing, or incrementally on sealed live frames.
// Keep 128s of tracking coordinates for delayed events.
export class PackingTracker {
  private frames: TrackerState["frames"] = new Array(historyLength)
  private pending: TrackerState["pending"] = new Map()
  private latest: TrackerState["latest"] = new Map()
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
    const sample = this.mode === "playing" && frame.halfPitchLength > 0
      ? packingSample(frame, this.period, metadata)
      : undefined
    this.frames[tick % historyLength] = sample
    const holder = sample?.holder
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
          this.add(this.pass(id, event))
        }
      }
    return this.takeChanges()
  }

  private add(change?: PackingChange) {
    if (!change) return
    this.changes ??= []
    this.changes.push(change)
  }

  private takeChanges() {
    const changes = this.changes ?? noChanges
    this.changes = undefined
    return changes
  }

  private revise(update: RealtimeMomentumEventUpdate, now: number) {
    const { event, revision, sequenceIndex: id } = update
    if (id !== event.sequenceIndex || !Number.isSafeInteger(id) || id < 0)
      return
    const latest = this.latest.get(id)
    const old = typeof latest === "object" ? latest : undefined
    const latestRevision = typeof latest === "number" ? latest : old?.revision
    if (latestRevision != null && latestRevision >= revision) return
    const { team, playerId, receiverPlayerId, completionTick, tick } = event
    const eligible =
      isCompletedPassOrCross(event.eventType) &&
      !(event.flags & THROW_IN_FLAG) &&
      reliablePlayerId(playerId) &&
      reliablePlayerId(receiverPlayerId) &&
      playerId !== receiverPlayerId
    const pass: PassRevision | undefined = eligible ? {
      revision, team, playerId, receiverPlayerId, tick, completionTick,
      singlePoint: event.trajectoryPoints?.length === 1,
      trajectoryStartLateralPosition: event.trajectoryStartLateralPosition,
      trajectoryStartLongitudinalPosition: event.trajectoryStartLongitudinalPosition,
      trajectoryEndLateralPosition: event.trajectoryEndLateralPosition,
      trajectoryEndLongitudinalPosition: event.trajectoryEndLongitudinalPosition,
    } : undefined
    this.latest.set(id, pass ?? revision)
    // Key pass and assist flags often arrive later. Preserve the measurement.
    if (pass && old && samePass(old, pass)) return
    this.pending.delete(id)
    const action = pass && this.resolvePass(id, pass, now)
    this.add(action ?? (old ? { id } : undefined))
  }

  private resolvePass(id: number, pass: PackingPass, now: number) {
    const { tick, completionTick } = pass
    if (
      !Number.isSafeInteger(tick) ||
      !Number.isSafeInteger(completionTick) ||
      tick < 0 ||
      completionTick <= tick ||
      completionTick - tick >= historyLength ||
      tick > now
    ) return
    if (now < completionTick) this.pending.set(id, pass)
    else return this.pass(id, pass)
  }

  private pass(id: number, event: PackingPass): PackingChange | undefined {
    const action = measurePass(event, this.at)
    if (action) return { id, action }
  }

  private finishCarry(carry: Carry): PackingChange | undefined {
    const action = measureCarry(carry.start, carry.end, carry.player)
    if (action) return { id: -action.startTick - 1, action }
  }

  finish(): readonly PackingChange[] {
    if (this.carry) this.add(this.finishCarry(this.carry))
    this.carry = undefined
    this.pending.clear()
    this.latest.clear()
    this.frames.fill(undefined)
    // A pending pass has a completion tick beyond the last observed frame.
    return this.takeChanges()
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
  measured: 0,
  carries: 0,
})

function teamSnapshot(total: PackingTotals, previous?: PackingSnapshot["teams"][TeamSide]) {
  if (previous && teamPackingKeys.every((key) => previous[key] === teamPackingValue(total, key)))
    return previous
  return {
    packing: teamPackingValue(total, "packing"),
    packingPass: teamPackingValue(total, "packingPass"),
    packingCarry: teamPackingValue(total, "packingCarry"),
    packingActions: teamPackingValue(total, "packingActions"),
    packingDefenders: teamPackingValue(total, "packingDefenders"),
  }
}

function samePlayer(left?: PackingStats, right?: Readonly<PackingStats>) {
  return left === right || (left != null && right != null &&
    left.packing === right.packing &&
    left.packingPass === right.packingPass &&
    left.packingCarry === right.packingCarry &&
    left.packingActions === right.packingActions &&
    left.packingDefenders === right.packingDefenders &&
    left.packingReceiving === right.packingReceiving)
}

// Apply a sparse journal of measurements. Superseded observations are subtracted
// before replacement. Published rows remain immutable during playback and seeks.
export class PackingHistory {
  private entries = new Map<number, PackingChange>()
  private teams = { home: totals(), away: totals() }
  private players = new Map<string, PackingStats>()
  private changedPlayers = new Set<string>()
  private dirty = true
  private output?: PackingSnapshot

  apply(changes: readonly PackingChange[]) {
    if (!changes.length) return
    for (const change of changes) {
      const { id, action } = change
      const previous = this.entries.get(id)?.action
      if (previous) {
        this.adjust(previous, id, -1)
        this.entries.delete(id)
        this.dirty = true
      }
      if (action) {
        this.entries.set(id, change)
        this.adjust(action, id, 1)
        this.dirty = true
      }
    }
  }

  private adjust(action: PackingAction, id: number, sign: number) {
    const { team } = action
    const total = this.teams[team]
    if (id < 0) total.carries += sign
    else total.measured += sign
    if (!action.bypassed.length) return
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
    if (this.output) this.changedPlayers.add(key)
  }

  snapshot(): PackingSnapshot {
    if (!this.dirty && this.output) return this.output
    const previous = this.output
    const home = teamSnapshot(this.teams.home, previous?.teams.home)
    const away = teamSnapshot(this.teams.away, previous?.teams.away)
    let byPlayer = previous?.byPlayer
    for (const key of this.changedPlayers) {
      if (!samePlayer(this.players.get(key), byPlayer?.get(key))) {
        byPlayer = undefined
        break
      }
    }
    this.changedPlayers.clear()
    this.dirty = false
    if (previous && home === previous.teams.home && away === previous.teams.away && byPlayer)
      return previous
    return (this.output = {
      teams: previous && home === previous.teams.home && away === previous.teams.away
        ? previous.teams
        : { home, away },
      byPlayer: byPlayer ?? new Map(this.players),
    })
  }

  actionDetails(): readonly PackingAction[] {
    const actions: PackingAction[] = []
    for (const { action } of this.entries.values()) {
      if (action?.bypassed.length) actions.push(action)
    }
    return actions
  }

  exportState() {
    return [...this.entries.values()]
  }
}
