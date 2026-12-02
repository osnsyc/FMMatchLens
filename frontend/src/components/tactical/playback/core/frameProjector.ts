import { formationGoalkeeper } from "@/components/formation/formationProjection"
import {
  projectPositionToTacticalBoard,
  validPitchHalf,
} from "@/components/tactical/shared/core/frameProjector"
import type { RealtimeFrame } from "@/api/realtimeMatch"
import type {
  TacticalMotionBall,
  TacticalMotionFrame,
  TacticalMotionPlayer,
} from "@/components/tactical/shared/core/types"
import type { MatchPlayer, TacticalEventPoint } from "@/types/match"
import type {
  TacticalPlayback,
  PlaybackRange,
  PlaybackFrameSource,
  PlaybackFrameWindow,
} from "./types"
import {
  playbackContextEvents,
  eventCompletionTick,
  PLAYBACK_CONTEXT_TICKS,
} from "./playbackRange"

const SECONDS_PER_TICK = 0.25

export function withPlaybackContext(
  playback: TacticalPlayback | null,
  contextEvents: readonly TacticalEventPoint[]
): TacticalPlayback | null {
  if (!playback) return null
  const startTick = playback.frames[0].tick
  const endTick = playback.frames.at(-1)!.tick
  const context = playbackContextEvents(contextEvents, { startTick, endTick }, [
    playback.id,
  ])
  return {
    ...playback,
    contextEvents: context,
    navigationRange: {
      startTick: Math.max(
        0,
        startTick - PLAYBACK_CONTEXT_TICKS,
        Math.min(startTick, context[0]?.tick ?? startTick)
      ),
      endTick: Math.min(
        endTick + PLAYBACK_CONTEXT_TICKS,
        Math.max(endTick, ...context.map(eventCompletionTick))
      ),
    },
  }
}

/** Per-playback, bounded cache. Raw frames are discarded after one projection. */
export class TacticalPlaybackFrameSource implements PlaybackFrameSource {
  private readonly cache = new Map<number, TacticalMotionFrame>()
  private ranges: { fromTick: number; toTick: number }[]
  private readonly requests = new Set<AbortController>()
  private disposed = false
  private readonly bounds: PlaybackRange
  private load?: (
    from: number,
    to: number,
    signal: AbortSignal
  ) => Promise<readonly RealtimeFrame[]>
  private project?: (
    frames: readonly RealtimeFrame[]
  ) => readonly TacticalMotionFrame[]
  constructor(
    initial: readonly TacticalMotionFrame[],
    bounds: PlaybackRange,
    load: (
      from: number,
      to: number,
      signal: AbortSignal
    ) => Promise<readonly RealtimeFrame[]>,
    project: (
      frames: readonly RealtimeFrame[]
    ) => readonly TacticalMotionFrame[]
  ) {
    this.bounds = bounds
    this.load = load
    this.project = project
    for (const frame of initial) this.cache.set(frame.tick, frame)
    this.ranges = initial.length
      ? [{ fromTick: initial[0].tick, toTick: initial.at(-1)!.tick }]
      : []
  }
  get cachedFrameCount() {
    return this.cache.size
  }
  getWindow(tick: number): PlaybackFrameWindow | undefined {
    const range = this.ranges.find(
      (range) => range.fromTick <= tick && range.toTick >= tick
    )
    if (!range) return undefined
    const frames = [...this.cache.values()]
      .filter(
        (frame) => frame.tick >= range.fromTick && frame.tick <= range.toTick
      )
      .sort((left, right) => left.tick - right.tick)
    return frames.length ? { ...range, frames } : undefined
  }
  async ensure(from: number, to: number, signal: AbortSignal) {
    if (this.disposed || signal.aborted)
      throw new DOMException("Aborted", "AbortError")
    const fromTick = Math.max(this.bounds.startTick, Math.floor(from))
    const toTick = Math.min(this.bounds.endTick, Math.ceil(to))
    const missing: { fromTick: number; toTick: number }[] = []
    let cursor = fromTick
    for (const range of this.ranges) {
      if (range.toTick < cursor) continue
      if (range.fromTick > toTick) break
      if (range.fromTick > cursor)
        missing.push({ fromTick: cursor, toTick: range.fromTick - 1 })
      cursor = Math.max(cursor, range.toTick + 1)
    }
    if (cursor <= toTick) missing.push({ fromTick: cursor, toTick })
    const controller = new AbortController()
    const abort = () => controller.abort()
    signal.addEventListener("abort", abort, { once: true })
    this.requests.add(controller)
    try {
      for (const range of missing) {
        const raw = await this.load!(
          range.fromTick,
          range.toTick,
          controller.signal
        )
        if (this.disposed || controller.signal.aborted)
          throw new DOMException("Aborted", "AbortError")
        const uncached = raw.filter(
          (frame) =>
            frame.tick >= this.bounds.startTick &&
            frame.tick <= this.bounds.endTick &&
            !this.cache.has(frame.tick)
        )
        if (uncached.length)
          for (const frame of this.project!(uncached))
            this.cache.set(frame.tick, frame)
        const ordered = [...this.ranges, range].sort(
          (left, right) => left.fromTick - right.fromTick
        )
        this.ranges = []
        for (const item of ordered) {
          const previous = this.ranges.at(-1)
          if (previous && item.fromTick <= previous.toTick + 1)
            previous.toTick = Math.max(previous.toTick, item.toTick)
          else this.ranges.push({ ...item })
        }
      }
      return this.getWindow(fromTick)
    } finally {
      signal.removeEventListener("abort", abort)
      this.requests.delete(controller)
    }
  }
  dispose() {
    this.disposed = true
    for (const request of this.requests) request.abort()
    this.requests.clear()
    this.cache.clear()
    this.ranges = []
    this.load = undefined
    this.project = undefined
  }
}

export function buildPlaybackFrames(
  frames: readonly RealtimeFrame[],
  start: number,
  end: number,
  players: ReadonlyMap<number, MatchPlayer>,
  rotateForDisplay: boolean
) {
  const playbackFrames: TacticalMotionFrame[] = []
  for (let frameIndex = start; frameIndex <= end; frameIndex += 1) {
    const frame = frames[frameIndex]
    const halfWidth = validPitchHalf(frame.halfPitchWidth)
    const halfLength = validPitchHalf(frame.halfPitchLength)
    if (!halfWidth || !halfLength) continue
    const ball = projectBallToTacticalBoard(
      frame,
      rotateForDisplay,
      halfWidth,
      halfLength
    )
    const playbackPlayers: TacticalMotionPlayer[] = []
    for (const player of frame.players) {
      if (
        !player.isOnPitch ||
        !Number.isFinite(player.x) ||
        !Number.isFinite(player.y)
      )
        continue
      const details = players.get(player.playerId)
      const hasAngle = Number.isFinite(player.angleDegrees)
      const rawAngleRadians = hasAngle
        ? (player.angleDegrees! * Math.PI) / 180
        : undefined
      const speedMetersPerSecond = (player.speedCentimetersPerSecond ?? 0) / 100
      const direction = rotateForDisplay ? -1 : 1
      const position = projectPositionToTacticalBoard(
        player.x,
        player.y,
        rotateForDisplay,
        halfWidth,
        halfLength
      )
      playbackPlayers.push({
        playerId: player.playerId,
        team: player.team,
        shirtNumber: details?.shirtNumber ?? details?.squadNumber,
        shirtName: details?.shirtName,
        isGoalkeeper: formationGoalkeeper(frame, player, details),
        x: position.x,
        y: position.y,
        angleDegrees: hasAngle
          ? normalizeAngle(
              player.angleDegrees! + 90 + (rotateForDisplay ? 180 : 0)
            )
          : undefined,
        velocityXPerTick:
          rawAngleRadians == null
            ? 0
            : (direction *
                Math.cos(rawAngleRadians) *
                speedMetersPerSecond *
                SECONDS_PER_TICK *
                100) /
              (halfLength * 2),
        velocityYPerTick:
          rawAngleRadians == null
            ? 0
            : (direction *
                Math.sin(rawAngleRadians) *
                speedMetersPerSecond *
                SECONDS_PER_TICK *
                100) /
              (halfWidth * 2),
      })
    }
    if (playbackPlayers.length > 0) {
      playbackFrames.push({
        tick: frame.tick,
        ballHolderPlayerId: frame.ballHolderPlayerId,
        players: playbackPlayers,
        ball,
      })
    }
  }
  return playbackFrames
}

export function projectBallToTacticalBoard(
  frame: RealtimeFrame,
  rotate: boolean,
  halfWidth: number,
  halfLength: number
): TacticalMotionBall | undefined {
  if (
    !Number.isFinite(frame.ballXCentimeters) ||
    !Number.isFinite(frame.ballYCentimeters) ||
    !Number.isFinite(frame.ballZCentimeters)
  )
    return undefined
  return {
    ...projectPositionToTacticalBoard(
      frame.ballXCentimeters / 100,
      frame.ballYCentimeters / 100,
      rotate,
      halfWidth,
      halfLength
    ),
    zCentimeters: frame.ballZCentimeters,
  }
}

export function needsDisplayRotation(event: TacticalEventPoint) {
  const reverseDirection = (event.flags & 0x100) !== 0
  return event.team === "home" ? !reverseDirection : reverseDirection
}

export {
  projectPositionToTacticalBoard,
  validPitchHalf,
} from "@/components/tactical/shared/core/frameProjector"
function normalizeAngle(value: number) {
  return ((value % 360) + 360) % 360
}
