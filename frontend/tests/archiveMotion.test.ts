import { describe, expect, it, vi } from "vitest"
import type { RealtimeFrame } from "@/api/realtimeMatch"
import { ReplayMotionSource } from "@/api/replay/replayMotionSource"
import { ArchiveMotionSession } from "@/components/tactical/archive/runtime/archiveMotionSession"

function frame(tick: number, position: number, period = 1): RealtimeFrame {
  return {
    tick,
    displayTick: tick,
    matchId: "archive",
    sequence: tick,
    period,
    halfPitchWidth: 50,
    halfPitchLength: 50,
    players: [
      {
        playerId: 1,
        team: "home",
        isOnPitch: true,
        x: 0,
        y: position,
        angleDegrees: 270,
      },
    ],
    ballXCentimeters: 0,
    ballYCentimeters: position * 100,
    ballZCentimeters: position * 10,
  } as RealtimeFrame
}
const details = new Map()

describe("archive motion driven by the timeline cursor", () => {
  it("skips stage 5 and unmarked frames during automatic playback without blending into them", () => {
    const frames = [
      { ...frame(0, 0), executedStage: 1 },
      { ...frame(1, 40), executedStage: 5 },
      { ...frame(2, 40), executedStage: null },
      frame(3, 40),
      { ...frame(4, 20), executedStage: 2 },
      { ...frame(5, 20), executedStage: 3 },
      { ...frame(6, 20), executedStage: 4 },
    ]
    const source = new ReplayMotionSource()
    const session = new ArchiveMotionSession()
    source.setFrames(frames)
    source.setPlaying(true)
    const before = source.advance(125, 1, true)
    expect(before.position).toBe(0.5)
    expect(session.sample(before, details).frame?.ball?.x).toBe(50)
    expect(source.advance(250, 1, true).position).toBe(4.5)
    source.seek(1)
    expect(source.getSnapshot().position).toBe(1)
    expect(source.advance(0, 1, true).position).toBe(4)
    expect(source.advance(250, 1, true).position).toBe(5)
    expect(source.advance(250, 1, true).position).toBe(6)
    source.seek(0)
    source.setPlaying(true)
    expect(source.advance(250, 1).position).toBe(1)
  })

  it("ends on the last playable tick when the replay tail has no playing stage", () => {
    const source = new ReplayMotionSource()
    source.setFrames([{ ...frame(0, 0), executedStage: 4 }, frame(1, 20)])
    source.setPlaying(true)
    const end = source.advance(250, 1, true)
    expect(end).toMatchObject({ position: 0, playing: false })
    expect(new ArchiveMotionSession().sample(end, details).status).toBe("ended")
  })

  it("does not advance an unmarked archive unless dead-ball playback is enabled", () => {
    const source = new ReplayMotionSource()
    source.setFrames([frame(0, 0), frame(1, 20)])
    source.setPlaying(true)
    expect(source.advance(250, 1, true)).toMatchObject({ position: 0, playing: false })
    source.setPlaying(true)
    expect(source.advance(250, 1).position).toBe(1)
  })

  it.each([0.5, 1, 2, 10, 20])(
    "follows timeline %sx and its exact fractional frame position",
    (speed) => {
      const frames = Array.from({ length: 100 }, (_, i) => frame(i, i))
      const source = new ReplayMotionSource(),
        session = new ArchiveMotionSession()
      source.setFrames(frames)
      source.setPlaying(true)
      const cursor = source.advance(125, speed)
      expect(cursor.frames).toBe(frames)
      expect(cursor.position).toBeCloseTo(speed / 2)
      const result = session.sample(cursor, details)
      expect(result.status).toBe("playing")
      expect(result.frame?.tick).toBeCloseTo(speed / 2)
      expect(result.frame?.players[0].x).toBeCloseTo(50 - speed / 2)
      expect(result.frame?.ball?.x).toBeCloseTo(50 - speed / 2)
    }
  )
  it("preserves fractional position through pause, resume and a speed change", () => {
    const source = new ReplayMotionSource()
    source.setFrames(Array.from({ length: 10 }, (_, i) => frame(i, i)))
    source.setPlaying(true)
    source.advance(125, 1)
    source.setPlaying(false)
    expect(source.advance(10000, 20).position).toBe(0.5)
    source.setPlaying(true)
    expect(source.advance(125, 2).position).toBe(1.5)
    source.setPlaying(false)
    expect(
      new ArchiveMotionSession().sample(source.getSnapshot(), details).status
    ).toBe("paused")
  })
  it("seeks immediately in both directions and settles at the exact final frame", () => {
    const source = new ReplayMotionSource(),
      session = new ArchiveMotionSession()
    source.setFrames([frame(0, 0), frame(1, 10), frame(2, 20)])
    source.seek(2)
    expect(session.sample(source.getSnapshot(), details)).toMatchObject({
      status: "ended",
      frame: { tick: 2 },
    })
    source.seek(0)
    expect(session.sample(source.getSnapshot(), details)).toMatchObject({
      status: "paused",
      frame: { tick: 0 },
    })
    source.setPlaying(true)
    const end = source.advance(1000, 20)
    expect(end.position).toBe(2)
    expect(end.playing).toBe(false)
    expect(session.sample(end, details).frame?.ball?.x).toBe(30)
  })
  it("keeps repeated raw tick coordinates and interpolates only the moving interval", () => {
    const frames = [frame(0, 20), frame(1, 20), frame(2, 20), frame(3, 23)]
    const original = structuredClone(frames),
      session = new ArchiveMotionSession()
    for (const position of [0, 0.5, 1, 1.5, 2, 2.5, 3]) {
      const result = session.sample(
        { frames, position, playing: true },
        details
      ).frame!
      const expected = position <= 2 ? 30 : 50 - 20 - (position - 2) * 3
      expect(result.players[0].x).toBeCloseTo(expected)
      expect(result.ball?.x).toBeCloseTo(expected)
    }
    expect(frames).toEqual(original)
  })
  it.each(["jump", "period", "identity"])(
    "holds instead of interpolating across a %s boundary",
    (boundary) => {
      const next = frame(
        boundary === "jump" ? 86 : 2,
        30,
        boundary === "period" ? 2 : 1
      )
      if (boundary === "identity") next.matchId = "other"
      const frames = [frame(1, 0), next],
        session = new ArchiveMotionSession()
      expect(
        session.sample({ frames, position: 0.5, playing: true }, details).frame
          ?.players[0].x
      ).toBe(50)
      expect(
        session.sample({ frames, position: 1, playing: false }, details).frame
          ?.players[0].x
      ).toBe(boundary === "period" ? 80 : 20)
    }
  )
  it("caches only two projected frames and releases them on source reset", () => {
    const frames = Array.from({ length: 1000 }, (_, i) => frame(i, i % 30)),
      session = new ArchiveMotionSession()
    for (let i = 0; i < frames.length; i++) {
      session.sample({ frames, position: i, playing: true }, details)
      expect(session.cacheSize).toBeLessThanOrEqual(2)
    }
    session.sample({ frames: [], position: 0, playing: false }, details)
    expect(session.cacheSize).toBe(0)
  })
  it("supports repeated subscriptions and clears archive references on disposal", () => {
    const source = new ReplayMotionSource(),
      receive = vi.fn(),
      frames = [frame(0, 0), frame(1, 1)]
    source.setFrames(frames)
    for (let i = 0; i < 100; i++) {
      const unsubscribe = source.subscribe(receive)
      expect(source.subscriberCount).toBe(1)
      source.seek(0)
      unsubscribe()
      expect(source.subscriberCount).toBe(0)
    }
    source.clear()
    expect(source.getSnapshot().frames).toHaveLength(0)
    expect(receive).toHaveBeenCalledTimes(100)
  })
  it("shows a paused archive immediately and honors reduced motion", () => {
    const source = new ReplayMotionSource(),
      session = new ArchiveMotionSession()
    source.setFrames([frame(0, 0), frame(1, 10)])
    expect(session.sample(source.getSnapshot(), details)).toMatchObject({
      status: "paused",
      frame: { tick: 0 },
    })
    source.seek(0.5)
    expect(
      session.sample(source.getSnapshot(), details, true).frame?.players[0].x
    ).toBe(50)
  })
})
