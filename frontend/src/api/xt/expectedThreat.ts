import type { CarryEvent } from "@/api/carries"
import { homeAttackDirection } from "@/api/matchPeriod"
import { isCompletedPassOrCross, THROW_IN_FLAG } from "@/api/momentumEventSemantics"
import { playerKey, reliablePlayerId } from "@/api/possession/buildPossessions"
import type { TacticalEventPoint, TeamSide } from "@/types/match"
import grid from "./grid.json"

// Calculated from 354 Premier League matches simulated with the FM 27.2.1 match engine.
// Attack always goes left to right.
if (
  grid.length !== 8 ||
  grid.some(
    (row) => row.length !== 12 || row.some((v) => !Number.isFinite(v) || v < 0)
  )
) {
  throw new Error("Expected an 8 × 12 grid of finite non-negative xT values")
}
export const xtGrid = grid.flat()
export const xtKeys = [
  "xt",
  "xtPositive",
  "xtPass",
  "xtPassPositive",
  "xtCross",
  "xtCrossPositive",
  "xtCarry",
  "xtCarryPositive",
] as const
export type XtMetric = (typeof xtKeys)[number]
type Kind = "xtPass" | "xtCross" | "xtCarry"
export type XtAction = {
  id: number
  team: TeamSide
  playerId: number
  receiverId?: number
  tick: number
  displayTick: number
  kind: Kind
  from: number
  to: number
  delta: number
}
export type XtStats = Record<XtMetric, number> & {
  moves: number
  carries: number
}
export type XtSnapshot = {
  teams: Record<TeamSide, Readonly<XtStats>>
  byPlayer: ReadonlyMap<string, Readonly<XtStats>>
  tracking: boolean
}

export function formatXt(value: number) {
  const formatted = value.toFixed(3)
  return formatted === "-0.000" ? "0.000" : formatted
}

export function isXtMetric(id: string): id is XtMetric {
  return xtKeys.some((key) => key === id)
}

export function teamXtValue(
  snapshot: XtSnapshot | undefined,
  team: TeamSide,
  key: XtMetric
) {
  const stats = snapshot?.teams[team]
  if (!stats?.moves) return undefined
  if (key.startsWith("xtCarry") && !snapshot?.tracking) return undefined
  if (
    (key.startsWith("xtPass") || key.startsWith("xtCross")) &&
    stats.moves === stats.carries
  )
    return undefined
  return stats[key]
}

export function xtCell(x: number, y: number) {
  const col = Math.max(0, Math.min(11, Math.floor((x * 12) / 100)))
  const row = Math.max(0, Math.min(7, Math.floor((y * 8) / 100)))
  return row * 12 + col
}

const empty = (): XtStats => ({
  xt: 0,
  xtPositive: 0,
  xtPass: 0,
  xtPassPositive: 0,
  xtCross: 0,
  xtCrossPositive: 0,
  xtCarry: 0,
  xtCarryPositive: 0,
  moves: 0,
  carries: 0,
})

// Round to ten decimal places so retractions and seeks don't leave residual
// values that change the sort order.
const round = (n: number) => Math.round(n * 1e10) / 1e10
function score(from: number, to: number) {
  return { from, to, delta: round(xtGrid[to] - xtGrid[from]) }
}

function passAction(
  id: number,
  point?: TacticalEventPoint
): XtAction | undefined {
  if (
    !point ||
    !isCompletedPassOrCross(point.nativeEventType) ||
    point.flags & THROW_IN_FLAG ||
    !reliablePlayerId(point.playerId)
  )
    return
  const { team, playerId, receiverPlayerId, tick, displayTick } = point
  // Older captures may only contain the trajectory polyline. A single
  // sample, or a still open trajectory, cannot establish a destination.
  const path = point.trajectoryPoints
  const completedPath =
    path && path.length >= 2 && (point.completionTick ?? 0) > tick
      ? path
      : undefined
  const startX = point.trajectoryStartX ?? completedPath?.[0].x ?? point.x
  const startY = point.trajectoryStartY ?? completedPath?.[0].y ?? point.y
  const endX = point.endX ?? completedPath?.at(-1)?.x
  const endY = point.endY ?? completedPath?.at(-1)?.y
  if (endX == null || endY == null) return
  if (![startX, startY, endX, endY].every(Number.isFinite)) return
  // Native projection already rotates both halves into the home team's view.
  const cell = (x: number, y: number) =>
    team === "home" ? xtCell(x, y) : xtCell(100 - x, 100 - y)
  return {
    id,
    team,
    playerId,
    receiverId: receiverPlayerId,
    tick,
    displayTick,
    kind: point.nativeEventType === 12 ? "xtCross" : "xtPass",
    ...score(cell(startX, startY), cell(endX, endY)),
  }
}

export class XtHistory {
  private actions = new Map<number, XtAction>()
  private teams = { home: empty(), away: empty() }
  private players = new Map<string, XtStats>()
  private output?: XtSnapshot
  private tracking = false

  constructor(state?: { actions: XtAction[]; tracking: boolean }) {
    if (state) {
      this.tracking = state.tracking
      for (const action of state.actions) this.replace(action.id, action)
    }
  }

  observeControl() {
    if (!this.tracking) {
      this.tracking = true
      this.output = undefined
    }
  }

  revise(id: number, point?: TacticalEventPoint) {
    if (Number.isSafeInteger(id) && id >= 0)
      this.replace(id, passAction(id, point))
  }

  reviseCarry(id: number, event?: CarryEvent) {
    if (!event) {
      this.replace(id)
      return
    }
    const {
      team,
      playerId,
      period,
      startTick,
      displayTick,
      halfPitchLength,
      halfPitchWidth,
      start,
      end,
    } = event
    if (
      halfPitchLength <= 0 ||
      halfPitchWidth <= 0 ||
      ![halfPitchLength, halfPitchWidth, start.x, start.y, end.x, end.y].every(
        Number.isFinite
      )
    )
      return
    this.observeControl()
    // Tracking coordinates are in metres, with longitudinal Y and lateral X.
    const direction = (event.homeAttackDirection ?? homeAttackDirection(period)) * (team === "home" ? 1 : -1)
    const cell = ({ x, y }: typeof start) =>
      xtCell(
        50 * (1 + (direction * y) / halfPitchLength),
        50 * (1 + (direction * x) / halfPitchWidth)
      )
    this.replace(id, {
      id,
      team,
      playerId,
      tick: startTick,
      displayTick,
      kind: "xtCarry",
      ...score(cell(start), cell(end)),
    })
  }

  private replace(id: number, action?: XtAction) {
    const old = this.actions.get(id)
    if (!old && !action) return
    if (old) {
      this.adjust(old, -1)
      this.actions.delete(id)
    }
    if (action) {
      this.adjust(action, 1)
      this.actions.set(id, action)
    }
    this.output = undefined
  }

  private adjust({ team, playerId, kind, delta }: XtAction, sign: number) {
    const key = playerKey(team, playerId)
    const player = { ...(this.players.get(key) ?? empty()) }
    const positive = `${kind}Positive` as const
    for (const row of [player, this.teams[team]]) {
      row.moves += sign
      if (kind === "xtCarry") row.carries += sign
      row.xt = round(row.xt + sign * delta)
      row[kind] = round(row[kind] + sign * delta)
      if (delta > 0) {
        row.xtPositive = round(row.xtPositive + sign * delta)
        row[positive] = round(row[positive] + sign * delta)
      }
    }
    if (player.moves) this.players.set(key, player)
    else this.players.delete(key)
  }

  snapshot(): XtSnapshot {
    return (this.output ??= {
      teams: { home: { ...this.teams.home }, away: { ...this.teams.away } },
      byPlayer: new Map(this.players),
      tracking: this.tracking,
    })
  }

  exportState() {
    return { actions: [...this.actions.values()], tracking: this.tracking }
  }
}
