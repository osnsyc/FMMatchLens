import type { RealtimeFrame } from "@/api/realtimeMatch"
import type { PlaybackRange } from "@/components/tactical/playback/core/types"
import type { TacticalEventPoint } from "@/types/match"

export type PlaybackFrameIndexRange = {
  start: number
  end: number
}

export type PlaybackCommand =
  | { type: "seek"; tick: number }
  | { type: "playing"; playing: boolean }
  | { type: "speed"; speed: number }

export const PLAYBACK_CONTEXT_TICKS = 30 * 4
export const PLAYBACK_CHUNK_TICKS = 8 * 4

/** Shares the renderer's cursor with controls without rerendering the board. */
export class TacticalPlaybackController {
  private snapshot = {
    tick: 0,
    playing: true,
    speed: 1,
    buffering: false,
    activeEventIds: [] as readonly string[],
  }
  private listeners = new Set<() => void>()
  private command?: (command: PlaybackCommand) => void
  private readonly boundaries: number[]
  private nextBoundary = -Infinity
  private sampledTick = -Infinity
  private initialized = false
  private readonly events: readonly TacticalEventPoint[]
  constructor(events: readonly TacticalEventPoint[] = []) {
    this.events = events
    this.boundaries = [
      ...new Set(
        events.flatMap((event) => [event.tick, eventCompletionTick(event)])
      ),
    ].sort((left, right) => left - right)
  }
  getSnapshot = () => this.snapshot
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  connect(command: (command: PlaybackCommand) => void) {
    this.command = command
    return () => {
      if (this.command === command) this.command = undefined
    }
  }
  publish(tick: number, playing: boolean, speed: number, buffering = false) {
    tick = Math.floor(tick)
    let active = this.snapshot.activeEventIds
    if (
      this.events.length &&
      (tick < this.sampledTick || tick >= this.nextBoundary)
    ) {
      let eventTick = -1
      for (const event of this.events)
        if (event.tick <= tick) eventTick = Math.max(eventTick, event.tick)
      active = this.events
        .filter(
          (event) =>
            event.tick === eventTick ||
            (event.tick <= tick && eventCompletionTick(event) > tick)
        )
        .map((event) => event.id)
      this.nextBoundary =
        this.boundaries.find((boundary) => boundary > tick) ?? Infinity
    }
    this.sampledTick = tick
    const sameEvents =
      active.length === this.snapshot.activeEventIds.length &&
      active.every((id, index) => id === this.snapshot.activeEventIds[index])
    if (
      this.initialized &&
      (this.events.length ? sameEvents : tick === this.snapshot.tick) &&
      playing === this.snapshot.playing &&
      speed === this.snapshot.speed &&
      buffering === this.snapshot.buffering
    )
      return
    this.initialized = true
    this.snapshot = {
      tick,
      playing,
      speed,
      buffering,
      activeEventIds: sameEvents ? this.snapshot.activeEventIds : active,
    }
    for (const listener of this.listeners) listener()
  }
  seek(tick: number) {
    if (Number.isFinite(tick)) this.command?.({ type: "seek", tick })
  }
  setPlaying(playing: boolean) {
    this.command?.({ type: "playing", playing })
  }
  setSpeed(speed: number) {
    if ([0.5, 1, 2].includes(speed)) this.command?.({ type: "speed", speed })
  }
}

export function playbackContextEvents(
  events: readonly TacticalEventPoint[],
  range: PlaybackRange,
  ids: readonly string[]
) {
  const ordered = [...events].sort(
    (left, right) =>
      left.tick - right.tick ||
      (left.sequenceIndex ?? 0) - (right.sequenceIndex ?? 0)
  )
  const involved = ordered
    .map((event, index) =>
      ids.includes(event.id) ||
      (event.tick >= range.startTick && event.tick <= range.endTick)
        ? index
        : -1
    )
    .filter((index) => index >= 0)
  if (!involved.length) return []
  return ordered
    .slice(Math.max(0, involved[0] - 5), involved.at(-1)! + 6)
    .filter(
      (event) =>
        ids.includes(event.id) ||
        (event.tick >= range.startTick - PLAYBACK_CONTEXT_TICKS &&
          event.tick <= range.endTick + PLAYBACK_CONTEXT_TICKS)
    )
}

export function eventCompletionTick(event: TacticalEventPoint) {
  return event.completionTick != null && event.completionTick >= event.tick
    ? event.completionTick
    : event.tick
}

/** Navigate relative to the displayed event, rather than replaying its start. */
export function playbackEventNeighbors<T extends { tick: number }>(
  events: readonly T[],
  tick: number
) {
  let currentTick = -Infinity
  for (const event of events) if (event.tick <= tick) currentTick = event.tick
  let previous: T | undefined
  let next: T | undefined
  for (const event of events) {
    if (event.tick < currentTick) previous = event
    if (event.tick > currentTick) {
      next = event
      break
    }
  }
  return { previous, next }
}

export function eventPlaybackRange(
  event: TacticalEventPoint,
  leadTicks = 0,
  followTicks = 0
): PlaybackRange {
  return {
    startTick: Math.max(0, event.tick - leadTicks),
    endTick: eventCompletionTick(event) + followTicks,
  }
}

export function frameIndexesForTickRange(
  frames: readonly RealtimeFrame[],
  range: PlaybackRange
): PlaybackFrameIndexRange | undefined {
  const start = lowerBoundFrameTick(frames, range.startTick)
  const end = upperBoundFrameTick(frames, range.endTick) - 1
  if (start >= frames.length || end <= start) return undefined
  return { start, end: Math.min(end, frames.length - 1) }
}

export function lowerBoundFrameTick(
  frames: readonly RealtimeFrame[],
  tick: number
) {
  let low = 0
  let high = frames.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (frames[middle].tick < tick) low = middle + 1
    else high = middle
  }
  return low
}

export function upperBoundFrameTick(
  frames: readonly RealtimeFrame[],
  tick: number
) {
  let low = 0
  let high = frames.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (frames[middle].tick <= tick) low = middle + 1
    else high = middle
  }
  return low
}
