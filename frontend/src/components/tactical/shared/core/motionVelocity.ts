import { playingPeriod } from "@/api/matchPeriod"

type Observation = {
  tick: number
  period?: number
  matchId: string
  displayTick?: number
  matchPeriod?: number | null
  playingPeriod?: number
}
type Position = { x: number; y: number }

/** FM angle zero points along +longitudinal Y, matching the board's +X. */
export function motionVelocity(
  speed: number | undefined,
  angle: number | undefined,
  current: Observation,
  position: Position,
  neighbor?: Observation,
  otherPosition?: Position,
  rotateForDisplay = false
) {
  const measured = measuredVelocity(speed, angle, rotateForDisplay)
  if (measured) return measured
  const direction = rotateForDisplay ? -1 : 1
  if (
    !neighbor ||
    !otherPosition ||
    current.matchId !== neighbor.matchId ||
    playingPeriod(current) !== playingPeriod(neighbor)
  )
    return undefined
  const ticks = current.tick - neighbor.tick
  // Four simulation ticks per second. Never infer movement across a gap.
  if (!Number.isFinite(ticks) || ticks === 0 || Math.abs(ticks) > 4)
    return undefined
  const x = (position.y - otherPosition.y) / (ticks * 0.25)
  const y = (position.x - otherPosition.x) / (ticks * 0.25)
  return Number.isFinite(x) && Number.isFinite(y) && Math.hypot(x, y) < 13
    ? { x: direction * x, y: direction * y }
    : undefined
}

export function measuredVelocity(
  speed: number | undefined,
  angle: number | undefined,
  rotateForDisplay: boolean
) {
  const direction = rotateForDisplay ? -1 : 1
  if (
    speed != null &&
    Number.isFinite(speed) &&
    speed >= 0 &&
    angle != null &&
    Number.isFinite(angle) &&
    angle >= 0 &&
    angle <= 360
  ) {
    const radians = (angle * Math.PI) / 180
    return {
      x: direction * speed * Math.cos(radians),
      y: direction * speed * Math.sin(radians),
    }
  }
}
