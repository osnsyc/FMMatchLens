import { describe, expect, it } from "vitest"
import { frameImpact } from "@/components/tactical/shared/core/pressureStats"
import { LiveMotionSource } from "@/api/liveMotionSource"
import type { RealtimeFrame } from "@/api/realtimeMatch"
import { LiveMotionSession } from "@/components/tactical/live/runtime/liveMotionSession"
import { ArchiveMotionSession } from "@/components/tactical/archive/runtime/archiveMotionSession"
import { buildPlaybackFrames } from "@/components/tactical/playback/core/frameProjector"

function raw(tick: number, distance: number) {
  return {
    tick,
    displayTick: tick,
    sequence: tick,
    matchId: "test",
    period: 2,
    executedStage: 1,
    halfPitchLength: 50,
    halfPitchWidth: 30,
    ballXCentimeters: 0,
    ballYCentimeters: 100,
    ballZCentimeters: 0,
    ballHolderPlayerId: 1,
    players: [
      {
        playerId: 1,
        team: "home",
        x: 0,
        y: 0,
        isOnPitch: true,
        speedCentimetersPerSecond: 0,
        angleDegrees: 0,
      },
      { playerId: 2, team: "away", x: 0, y: distance, isOnPitch: true },
      { playerId: 3, team: "away", x: 0, y: 0, isOnPitch: false },
    ],
  } as unknown as RealtimeFrame
}

describe("physical impact observations", () => {
  const details = new Map()
  it("uses the same raw anchor for live and archive motion", () => {
    const frames = [raw(1, 6), raw(3, 4), raw(4, 3)]
    const archive = new ArchiveMotionSession()
    const cursor = { frames, position: 1.5, playing: false }
    const interpolated = archive.sample(cursor, details).frame!
    expect(interpolated.tick).toBe(3.5)
    const live = new LiveMotionSession()
    const source = new LiveMotionSource()
    source.subscribe((s) => live.push(s))
    source.publish(frames[0], true, 0)
    source.publish(frames[1], true, 500)
    for (const frame of [
      live.sample(500, details, true).frame!,
      interpolated.sample!,
    ]) {
      expect(frameImpact(frame)).toMatchObject({
        tick: 3,
        impactSec: 0.625,
        defenderId: 2,
        nearCount: 1,
      })
      expect(frame.tick).toBe(3)
      expect(frame.observation).toMatchObject({
        matchId: "test",
        period: 2,
        executedStage: 1,
      })
      expect(frame.pitchDimensions).toEqual({ length: 100, width: 60 })
      expect(frame.ball?.positionMeters).toEqual({ x: 51, y: 30 })
      expect(frame.players).toHaveLength(2)
      expect(frame.players[1].positionMeters).toEqual({ x: 54, y: 30 })
      expect(frame.players[1].velocity).toEqual({ x: -4, y: 0 })
    }
    const first = archive.sample(
      { ...cursor, position: 0, seekVersion: 1 },
      details
    ).frame!.sample!
    expect(frameImpact(first)?.partial).toBe(true)
    expect(first.players[1].displayOnlyVelocity).toBe(true)
    expect(first.players[1].velocity?.x).toBe(-4)
    expect(first.players[0].displayOnlyVelocity).toBe(false)
  })
  it("replaces live revisions without a second interval, retaining missing positions", () => {
    const source = new LiveMotionSource()
    const live = new LiveMotionSession()
    source.subscribe((s) => live.push(s))
    source.publish(raw(1, 5), true, 0)
    source.publish(raw(1, 4), true, 100, new Set([2]))
    expect(live.bufferCount).toBe(1)
    const revision = live.sample(100, details, true).frame!
    expect(revision.players[1].positionMeters?.x).toBe(54)
    expect(revision.observation?.missingPositions).toEqual([
      { playerId: 2, team: "away" },
    ])
    source.publish(raw(2, 3), true, 250)
    expect(
      live.sample(250, details, true).frame!.players[1].displayOnlyVelocity
    ).toBe(true)
  })
  it("keeps dropped opponents distinct from substitutes and rejects long gaps", () => {
    const frames = [raw(1, 5), raw(6, 3), raw(7, NaN)]
    const archive = new ArchiveMotionSession()
    const sample = (position: number) => archive.sample({ frames, position, playing: false }, details).frame!
    expect(sample(1).players[1].velocity).toBeUndefined()
    expect(sample(2).observation?.missingPositions).toEqual([
      { playerId: 2, team: "away" },
    ])
  })
  it("omits pressure observations from event clip frames", () => {
    const [clip] = buildPlaybackFrames([raw(1, 5)], 0, 0, details, false)
    expect(clip.observation).toBeUndefined()
    expect(frameImpact(clip)).toBeNull()
  })
})
