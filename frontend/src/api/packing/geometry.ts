import { homeAttackDirection } from "@/api/matchPeriod"
import { reliablePlayerId } from "@/api/possession/buildPossessions"
import type {
  RealtimeFrame,
  RealtimeMatchMetadata,
  RealtimeMomentumEvent,
  RealtimePlayer,
} from "@/api/realtimeMatch"
import { formationGoalkeeper } from "@/components/formation/formationProjection"
import type { TeamSide } from "@/types/match"

export type TrackingSample = {
  frame: RealtimeFrame
  metadata?: RealtimeMatchMetadata | null
  period: number
  x: number
  y: number
}

export function hasTrackedBall(sample?: TrackingSample): sample is TrackingSample {
  return sample != null && Number.isFinite(sample.x) && Number.isFinite(sample.y)
}

export type PackingAction = {
  team: TeamSide
  playerId: number
  receiverId?: number
  startTick: number
  endTick: number
  displayTick: number
  bypassed: number[]
  defenders: number[]
  recovered: number[]
}

function squared(x: number, y: number) {
  return x * x + y * y
}

function distanceToGoal(
  sample: TrackingSample,
  team: TeamSide,
  point: { x: number; y: number } = sample
) {
  const direction =
    homeAttackDirection(sample.period) * (team === "home" ? 1 : -1)
  return squared(point.x, point.y - direction * sample.frame.halfPitchLength)
}

function opposition(sample: TrackingSample, team: TeamSide) {
  const distances = new Map<number, number>()
  let keeper: number | undefined
  for (const player of sample.frame.players) {
    if (!player.isOnPitch || player.team === team) continue
    if (
      !reliablePlayerId(player.playerId) ||
      distances.has(player.playerId) ||
      keeper === player.playerId
    )
      return
    const legacy =
      sample.frame.tactics == null
        ? sample.metadata?.players.find(
            (p) => p.playerId === player.playerId && p.team === player.team
          )
        : undefined
    if (formationGoalkeeper(sample.frame, player, legacy)) {
      if (keeper != null) return
      keeper = player.playerId
      continue
    }
    const distance = distanceToGoal(sample, team, player)
    if (!Number.isFinite(distance)) return
    distances.set(player.playerId, distance)
  }
  // Do not silently treat an unknown goalkeeper as an outfielder.
  if (keeper != null && distances.size && distances.size <= 10) return distances
}

export function measurePacking(
  start: TrackingSample,
  end: TrackingSample,
  team: TeamSide,
  playerId: number,
  receiverId?: number
): PackingAction | undefined {
  if (
    start.period !== end.period ||
    end.frame.tick <= start.frame.tick ||
    start.frame.halfPitchLength !== end.frame.halfPitchLength
  )
    return
  const before = distanceToGoal(start, team)
  const after = distanceToGoal(end, team)
  if (
    !Number.isFinite(before) ||
    !Number.isFinite(after) ||
    !(start.frame.halfPitchLength > 0)
  )
    return
  if (receiverId == null && after >= before) return
  const a = opposition(start, team)
  const b = opposition(end, team)
  if (!a || !b || a.size !== b.size) return
  const bypassed: number[] = []
  const recovered: number[] = []
  for (const [id, d] of a) {
    const next = b.get(id)
    // A missing track, substitution or dismissal is not a bypass.
    if (next == null) return
    if (d < before && next >= after) bypassed.push(id)
    if (d >= before && next < after) recovered.push(id)
  }
  const defenders = bypassed.length
    ? [...a]
        .sort(([i, left], [j, right]) => left - right || i - j)
        .slice(0, 5)
        .map(([id]) => id)
        .filter((id) => bypassed.includes(id))
    : []
  return {
    team,
    playerId,
    receiverId,
    startTick: start.frame.tick,
    endTick: end.frame.tick,
    displayTick: start.frame.displayTick,
    bypassed,
    defenders,
    recovered,
  }
}

// Holder flags can linger during stoppages. Verify proximity in pitch metres.
export function controlledPlayer(sample: TrackingSample, id: number) {
  const player = sample.frame.players.find(
    (p) => p.playerId === id && p.isOnPitch
  )
  if (player && squared(player.x - sample.x, player.y - sample.y) <= 9)
    return player
}

export function measureCarry(
  start: TrackingSample,
  end: TrackingSample,
  player: RealtimePlayer
) {
  const last = controlledPlayer(end, player.playerId)
  if (
    !last ||
    last.team !== player.team ||
    squared(last.x - player.x, last.y - player.y) < 1 ||
    distanceToGoal(end, player.team, last) >=
      distanceToGoal(start, player.team, player)
  )
    return
  return measurePacking(start, end, player.team, player.playerId)
}

export function measurePass(
  event: RealtimeMomentumEvent,
  at: (tick: number) => TrackingSample | undefined
) {
  const {
    tick, completionTick, team, playerId, receiverPlayerId, trajectoryPoints,
    trajectoryStartLateralPosition: startX,
    trajectoryStartLongitudinalPosition: startY,
    trajectoryEndLateralPosition: endX,
    trajectoryEndLongitudinalPosition: endY,
  } = event
  if (
    trajectoryPoints?.length === 1 ||
    startX == null || startY == null || endX == null || endY == null
  ) return
  const start = at(tick)
  const end = at(completionTick)
  if (!start || !end) return

  return measurePacking(
    { ...start, x: startX, y: startY },
    { ...end, x: endX, y: endY },
    team, playerId, receiverPlayerId
  )
}
