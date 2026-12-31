import {
  carryEvent,
  CarryTracker,
  type CarryEvent,
  type CarryState,
  type ControlledRun,
  type TrackingSample,
} from "@/api/carries"
import { carryBoundaryTick, isBallReleaseEvent, isCompletedPassOrCross, THROW_IN_FLAG } from "@/api/momentumEventSemantics"
import { playingPeriod, type AttackDirection } from "@/api/matchPeriod"
import { playerKey, reliablePlayerId } from "@/api/possession/buildPossessions"
import { periodMode } from "@/api/possession/possessionRules"
import type {
  RealtimeFrame,
  RealtimeMatchMetadata,
  RealtimeMomentumEventUpdate,
} from "@/api/realtimeMatch"
import type { TeamSide } from "@/types/match"
import {
  measureCarry,
  measurePass,
  packingSample,
  type PackingAction,
  type PackingPass,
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

// Pass keys are native sequence indices. Negative keys identify separate holder runs.
export type PackingChange = {
  id: number
  action?: PackingAction
}
const noChanges: readonly PackingChange[] = []
const historyLength = 512
type PassRevision = PackingPass & { revision: number }
type CarryRevisionListener = (id: number, event?: CarryEvent) => void

type CarryTick = { tick: number; before: CarryState; changeIds?: number[] }
type PendingDirectionFrame = {
  frame: RealtimeFrame
  updates: readonly RealtimeMomentumEventUpdate[]
  metadata?: RealtimeMatchMetadata | null
}
type CarryRelease = { tick: number; completionTick: number; playerId: number; team: TeamSide }
type TrackerState = {
  pendingDirection: PendingDirectionFrame[]
  frames: (TrackingSample | undefined)[]
  pending: Map<number, PackingPass>
  latest: Map<number, number | PassRevision>
  carry: CarryState
  carryTicks: (CarryTick | undefined)[]
  carryEndById: Map<number, { endTick: number; packed: boolean }>
  boundaryByEvent: Map<number, number>
  carryBoundaries: Map<number, number>
  releaseByEvent: Map<number, CarryRelease>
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
  private pendingDirection: PendingDirectionFrame[] = []
  private frames: TrackerState["frames"] = new Array(historyLength)
  private pending: TrackerState["pending"] = new Map()
  private latest: TrackerState["latest"] = new Map()
  private carries = new CarryTracker((sample, playerId) =>
    this.playerInFlight(sample.possessionTeam, playerId, sample.frame.tick)
  )
  private carryTicks: TrackerState["carryTicks"] = new Array(historyLength)
  private carryEndById = new Map<number, { endTick: number; packed: boolean }>()
  private boundaryByEvent = new Map<number, number>()
  private carryBoundaries = new Map<number, number>()
  private releaseByEvent = new Map<number, CarryRelease>()
  private releaseTicks = new Map<number, number>()
  private playerReleases = new Map<number, CarryRelease[]>()
  get activeRun() {
    return this.carries.active
  }
  private period = 1
  private mode: TrackerState["mode"] = "playing"
  private changes?: PackingChange[]
  private at = (tick: number) => {
    const sample = this.frames[tick % historyLength]
    return sample?.frame.tick === tick ? sample : undefined
  }

  private readonly onCarryRevision?: CarryRevisionListener

  constructor(onCarryRevision?: CarryRevisionListener) {
    this.onCarryRevision = onCarryRevision
  }

  append(
    frame: RealtimeFrame,
    updates: readonly RealtimeMomentumEventUpdate[],
    metadata?: RealtimeMatchMetadata | null
  ) {
    const direction = frame.firstHalfAttackDirection
    if (direction === null) {
      this.pendingDirection.push({ frame, updates, metadata })
      return noChanges
    }
    if (!this.pendingDirection.length)
      return this.appendOriented(frame, updates, metadata, direction)
    const pending = this.pendingDirection
    this.pendingDirection = []
    const changes: PackingChange[] = []
    for (const entry of pending)
      changes.push(...this.appendOriented(entry.frame, entry.updates, entry.metadata, direction))
    changes.push(...this.appendOriented(frame, updates, metadata, direction))
    return changes
  }

  private appendOriented(
    frame: RealtimeFrame,
    updates: readonly RealtimeMomentumEventUpdate[],
    metadata: RealtimeMatchMetadata | null | undefined,
    direction: AttackDirection | undefined
  ) {
    this.period = playingPeriod(frame, this.period)
    this.mode = periodMode(frame.matchPeriod, this.mode)
    const { tick } = frame
    const sample = this.mode === "playing" && frame.halfPitchLength > 0
      ? packingSample(frame, this.period, metadata, direction)
      : undefined
    this.frames[tick % historyLength] = sample
    let rebuildFrom = tick
    if (!frame.missingMomentumSequences) {
      for (const update of updates) {
        const boundary = this.revise(update, tick)
        if (boundary != null) rebuildFrom = Math.min(rebuildFrom, boundary)
      }
    }
    if (rebuildFrom < tick) this.rebuildCarries(rebuildFrom, tick)
    this.appendCarry(tick, sample)
    if (this.pending.size)
      for (const [id, event] of this.pending) {
        if (tick >= event.completionTick) {
          this.pending.delete(id)
          this.add(this.pass(id, event))
        }
      }
    return this.takeChanges()
  }

  private appendCarry(tick: number, sample?: TrackingSample) {
    const before = this.carries.exportState()
    const observation = this.carryBoundaries.has(tick) ? undefined : sample
    let changeIds: number[] | undefined
    const beforeMissingBoundary =
      this.carryBoundaries.has(tick - 1) || this.releaseTicks.has(tick - 1)
    const afterRelease = this.releaseTicks.has(tick)
    const releases = beforeMissingBoundary || afterRelease
      ? { before: beforeMissingBoundary, after: afterRelease }
      : undefined
    for (const run of this.carries.append(observation, releases)) {
      const id = this.recordCarry(run)
      if (id == null) continue
      changeIds ??= []
      changeIds.push(id)
    }
    this.carryTicks[tick % historyLength] = { tick, before, changeIds }
  }

  private rebuildCarries(from: number, now: number) {
    const earliest = Math.max(from, now - historyLength + 1)
    const expiredStop = from < earliest && this.carryBoundaries.has(from)
    const expiredRelease = from < earliest && this.releaseTicks.has(from)
    const crossesExpiredBoundary = (start: number, end: number) =>
      start <= from && ((expiredStop && from <= end) || (expiredRelease && from < end))
    if (expiredStop || expiredRelease) {
      for (const [id, { endTick }] of this.carryEndById)
        if (crossesExpiredBoundary(-id - 1, endTick)) this.retractCarry(id)
    }
    let start: CarryTick | undefined
    // Retract old measurements first. A carry may keep its start ID and close
    // on a different tick once the stoppage is known.
    for (let tick = earliest; tick < now; tick++) {
      const entry = this.carryTicks[tick % historyLength]
      if (entry?.tick !== tick) continue
      start ??= entry
      if (entry.changeIds) for (const id of entry.changeIds) this.retractCarry(id)
    }
    const before = start?.before ?? this.carries.exportState()
    const active = before.active
    // If tracking around the boundary has expired, discard the affected prefix.
    // Recent observations can still form a new run.
    if (active && crossesExpiredBoundary(active.start.frame.tick, active.end.frame.tick))
      this.carries.reset()
    else if (start) this.carries.restoreState(before)
    if (!start) return
    for (let tick = start.tick; tick < now; tick++)
      if (this.carryTicks[tick % historyLength]?.tick === tick)
        this.appendCarry(tick, this.at(tick))
  }

  private retractCarry(id: number) {
    const previous = this.carryEndById.get(id)
    if (!previous) return
    this.carryEndById.delete(id)
    if (previous.packed) this.add({ id })
    this.onCarryRevision?.(id)
  }

  private reviseBoundary(id: number, next?: number) {
    const previous = this.boundaryByEvent.get(id)
    if (previous === next) return
    let changed: number | undefined
    if (previous != null) {
      const remaining = (this.carryBoundaries.get(previous) ?? 0) - 1
      if (remaining > 0) this.carryBoundaries.set(previous, remaining)
      else {
        this.carryBoundaries.delete(previous)
        changed = previous
      }
    }
    if (next == null) this.boundaryByEvent.delete(id)
    else {
      this.boundaryByEvent.set(id, next)
      const count = this.carryBoundaries.get(next) ?? 0
      this.carryBoundaries.set(next, count + 1)
      if (!count) changed = Math.min(changed ?? next, next)
    }
    return changed
  }

  private reviseRelease(id: number, next?: CarryRelease) {
    const previous = this.releaseByEvent.get(id)
    if (previous?.tick === next?.tick && previous?.completionTick === next?.completionTick &&
      previous?.playerId === next?.playerId && previous?.team === next?.team) return
    if (previous) this.indexRelease(previous, false)
    if (next) {
      this.releaseByEvent.set(id, next)
      this.indexRelease(next, true)
    } else this.releaseByEvent.delete(id)
    return Math.min(previous?.tick ?? Infinity, next?.tick ?? Infinity)
  }

  private indexRelease(release: CarryRelease, add: boolean) {
    const { tick, playerId } = release
    const count = (this.releaseTicks.get(tick) ?? 0) + (add ? 1 : -1)
    if (count) this.releaseTicks.set(tick, count)
    else this.releaseTicks.delete(tick)
    if (!reliablePlayerId(playerId)) return
    const flights = this.playerReleases.get(playerId) ?? []
    if (add) {
      flights.push(release)
      flights.sort((a, b) => a.completionTick - b.completionTick)
      this.playerReleases.set(playerId, flights)
    } else {
      const index = flights.indexOf(release)
      if (index >= 0) flights.splice(index, 1)
      if (!flights.length) this.playerReleases.delete(playerId)
    }
  }

  private playerInFlight(team: TeamSide | undefined, playerId: number, tick: number) {
    const flights = this.playerReleases.get(playerId)
    if (!flights) return false
    for (let index = flights.length - 1; index >= 0; index--) {
      const flight = flights[index]
      if (flight.completionTick <= tick) break
      if (flight.team === team && flight.tick < tick) return true
    }
    return false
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
    const boundary = carryBoundaryTick(event)
    const carryChange = this.reviseBoundary(id,
      boundary != null && Number.isSafeInteger(boundary) && boundary >= 0 ? boundary : undefined)
    const { team, playerId, receiverPlayerId, completionTick, tick } = event
    const releaseChange = this.reviseRelease(id,
      isBallReleaseEvent(event.eventType) && Number.isSafeInteger(tick) && tick >= 0
        ? { tick, completionTick: Number.isSafeInteger(completionTick) ? completionTick : tick, team, playerId }
        : undefined)
    const rebuildFrom = Math.min(carryChange ?? Infinity, releaseChange ?? Infinity)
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
    if (pass && old && samePass(old, pass)) return rebuildFrom
    this.pending.delete(id)
    const action = pass && this.resolvePass(id, pass, now)
    this.add(action ?? (old ? { id } : undefined))
    return rebuildFrom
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

  private recordCarry(run: ControlledRun): number | undefined {
    const action = measureCarry(run)
    const event = this.onCarryRevision ? carryEvent(run) : undefined
    if (!action && !event) return
    const id = -1 - run.start.frame.tick
    this.carryEndById.set(id, { endTick: run.end.frame.tick, packed: action != null })
    if (action) this.add({ id, action })
    if (event) this.onCarryRevision?.(id, event)
    return id
  }

  finish(): readonly PackingChange[] {
    this.pendingDirection = []
    for (const carry of this.carries.append()) this.recordCarry(carry)
    this.pending.clear()
    this.latest.clear()
    this.frames.fill(undefined)
    this.carryTicks.fill(undefined)
    this.carryEndById.clear()
    this.boundaryByEvent.clear()
    this.carryBoundaries.clear()
    this.releaseByEvent.clear()
    this.releaseTicks.clear()
    this.playerReleases.clear()
    // A pending pass has a completion tick beyond the last observed frame.
    return this.takeChanges()
  }

  exportState(): TrackerState {
    return {
      pendingDirection: this.pendingDirection.slice(),
      frames: this.frames.slice(),
      pending: new Map(this.pending),
      latest: new Map(this.latest),
      carry: this.carries.exportState(),
      carryTicks: this.carryTicks.slice(),
      carryEndById: new Map(this.carryEndById),
      boundaryByEvent: new Map(this.boundaryByEvent),
      carryBoundaries: new Map(this.carryBoundaries),
      releaseByEvent: new Map(this.releaseByEvent),
      period: this.period,
      mode: this.mode,
    }
  }
  restoreState(state: TrackerState) {
    this.pendingDirection = state.pendingDirection.slice()
    this.frames = state.frames.slice()
    this.pending = new Map(state.pending)
    this.latest = new Map(state.latest)
    this.carries.restoreState(state.carry)
    this.carryTicks = state.carryTicks.slice()
    this.carryEndById = new Map(state.carryEndById)
    this.boundaryByEvent = new Map(state.boundaryByEvent)
    this.carryBoundaries = new Map(state.carryBoundaries)
    this.releaseByEvent = new Map(state.releaseByEvent)
    this.releaseTicks.clear()
    this.playerReleases.clear()
    for (const release of this.releaseByEvent.values()) this.indexRelease(release, true)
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
