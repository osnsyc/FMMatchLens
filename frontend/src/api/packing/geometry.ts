import { homeAttackDirection } from "@/api/matchPeriod"
import { reliablePlayerId } from "@/api/possession/buildPossessions"
import type { RealtimeFrame, RealtimeMatchMetadata, RealtimeMomentumEvent, RealtimePlayer } from "@/api/realtimeMatch"
import { formationGoalkeeper } from "@/components/formation/formationProjection"
import type { TeamSide } from "@/types/match"

export type TrackingPlayer = Pick<RealtimePlayer, "playerId" | "team" | "isOnPitch" | "x" | "y"> & {
  goalkeeper: boolean
}

export type TrackingSample = {
  frame: Pick<RealtimeFrame, "tick" | "displayTick" | "halfPitchLength"> & {
    players: readonly TrackingPlayer[]
  }
  period: number
  x: number
  y: number
  holder?: number
}

export function hasTrackedBall(sample?: TrackingSample): sample is TrackingSample {
  return sample != null && Number.isFinite(sample.x) && Number.isFinite(sample.y)
}

const legacyKeeperFlags = new WeakMap<RealtimeMatchMetadata, Record<TeamSide, Map<number, boolean>>>()

function legacyKeepers(metadata: RealtimeMatchMetadata) {
  let flags = legacyKeeperFlags.get(metadata)
  if (!flags) {
    flags = { home: new Map(), away: new Map() }
    for (const player of metadata.players) {
      const team = flags[player.team]
      if (!team.has(player.playerId)) {
        team.set(player.playerId, formationGoalkeeper({}, player, player))
      }
    }
    legacyKeeperFlags.set(metadata, flags)
  }
  return flags
}

export function packingSample(
  frame: RealtimeFrame,
  period: number,
  metadata?: RealtimeMatchMetadata | null
): TrackingSample {
  const players: TrackingPlayer[] = []
  const usesLegacyRoles = frame.tactics === undefined || (frame.tactics === null && frame.legacyFormation)
  const legacy = usesLegacyRoles && metadata ? legacyKeepers(metadata) : undefined
  const hasObservedRoles = frame.tactics != null && !frame.legacyFormation
  let holder = frame.ballHolderPlayerId || undefined
  for (const player of frame.players) {
    if (holder == null && player.isBallHolder) holder = player.playerId
    if (!player.isOnPitch) continue
    players.push({
      playerId: player.playerId,
      team: player.team,
      x: player.x,
      y: player.y,
      isOnPitch: true,
      goalkeeper: hasObservedRoles
        ? formationGoalkeeper(frame, player)
        : (legacy?.[player.team].get(player.playerId) ?? false),
    })
  }
  return {
    frame: {
      tick: frame.tick,
      displayTick: frame.displayTick,
      halfPitchLength: frame.halfPitchLength,
      players,
    },
    period,
    x: frame.ballXCentimeters / 100,
    y: frame.ballYCentimeters / 100,
    holder,
  }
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
    if (player.goalkeeper) {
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
  player: TrackingPlayer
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

export type PackingPass = Pick<
  RealtimeMomentumEvent,
  "tick" | "completionTick" | "team" | "playerId" | "receiverPlayerId" |
  "trajectoryStartLateralPosition" | "trajectoryStartLongitudinalPosition" |
  "trajectoryEndLateralPosition" | "trajectoryEndLongitudinalPosition"
> & { singlePoint: boolean }

export function measurePass(
  event: PackingPass,
  at: (tick: number) => TrackingSample | undefined
) {
  const {
    tick, completionTick, team, playerId, receiverPlayerId, singlePoint,
    trajectoryStartLateralPosition: startX,
    trajectoryStartLongitudinalPosition: startY,
    trajectoryEndLateralPosition: endX,
    trajectoryEndLongitudinalPosition: endY,
  } = event
  if (
    singlePoint ||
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
