import type { RealtimeFrame } from "@/api/realtimeMatch"

export type ReplayMotionStatus = "buffering" | "playing" | "paused" | "ended"
export type ReplayMotionSnapshot = {
  frames: readonly RealtimeFrame[]
  position: number
  playing: boolean
  seekVersion?: number
  skipDeadBallTime?: boolean
  ended?: boolean
}

/** Shares the timeline's fractional frame cursor; owns no timer or frame copies. */
export class ReplayMotionSource {
  private snapshot: ReplayMotionSnapshot = {
    frames: [],
    position: 0,
    playing: false,
  }
  private listeners = new Set<(snapshot: ReplayMotionSnapshot) => void>()
  getSnapshot() {
    return this.snapshot
  }
  get subscriberCount() {
    return this.listeners.size
  }
  subscribe(listener: (snapshot: ReplayMotionSnapshot) => void) {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  setFrames(frames: readonly RealtimeFrame[]) {
    if (frames === this.snapshot.frames) return
    this.snapshot = { frames, position: 0, playing: false }
    this.publish()
  }
  seek(position: number) {
    if (!Number.isFinite(position)) return
    this.snapshot = {
      ...this.snapshot,
      position: this.clamp(position),
      ended: false,
      seekVersion: (this.snapshot.seekVersion ?? 0) + 1,
    }
    this.publish()
  }
  setPlaying(playing: boolean) {
    if (playing === this.snapshot.playing) return
    this.snapshot = { ...this.snapshot, playing, ended: playing ? false : this.snapshot.ended }
    this.publish()
  }
  advance(elapsedMilliseconds: number, speed: number, skipDeadBallTime = false) {
    const previous = this.snapshot
    if (
      !previous.playing ||
      !previous.frames.length ||
      !Number.isFinite(elapsedMilliseconds) ||
      !Number.isFinite(speed) ||
      speed <= 0
    )
      return previous
    const distance = (Math.max(0, elapsedMilliseconds) * speed) / 250
    const { position, ended } = skipDeadBallTime
      ? advanceThroughPlayingStages(previous.frames, previous.position, distance)
      : { position: this.clamp(previous.position + distance), ended: false }
    const playing = !ended && position < previous.frames.length - 1
    this.snapshot = { ...previous, position, playing, skipDeadBallTime, ended }
    this.publish()
    return this.snapshot
  }
  clear() {
    this.snapshot = { frames: [], position: 0, playing: false }
    this.publish()
  }
  private clamp(position: number) {
    return Math.max(
      0,
      Math.min(Math.max(0, this.snapshot.frames.length - 1), position)
    )
  }
  private publish() {
    for (const listener of this.listeners) listener(this.snapshot)
  }
}

export function hasPlayingStage(frame: Pick<RealtimeFrame, "executedStage">) {
  const stage = frame.executedStage
  return stage === 1 || stage === 2 || stage === 3 || stage === 4
}

function advanceThroughPlayingStages(frames: readonly RealtimeFrame[], start: number, distance: number) {
  const last = frames.length - 1
  let position = start
  let remaining = distance
  while (position <= last) {
    const index = Math.floor(position)
    if (!hasPlayingStage(frames[index])) {
      let next = index + 1
      while (next <= last && !hasPlayingStage(frames[next])) next++
      if (next > last) {
        let previous = index - 1
        while (previous >= 0 && !hasPlayingStage(frames[previous])) previous--
        return { position: previous >= 0 ? previous : start, ended: true }
      }
      position = next
      continue
    }
    if (index === last) return { position: last, ended: true }
    const step = index + 1 - position
    if (remaining < step) return { position: position + remaining, ended: false }
    remaining -= step
    position = index + 1
  }
  return { position: last, ended: true }
}
