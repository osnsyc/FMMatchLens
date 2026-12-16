import { describe, expect, it } from "vitest"
import type { RealtimeFrame } from "@/api/realtimeMatch"
import type { MotionSample } from "@/api/liveMotionSource"
import { ReplayMotionSource } from "@/api/replay/replayMotionSource"
import { ArchiveMotionSession } from "@/components/tactical/archive/runtime/archiveMotionSession"
import { LiveMotionSession } from "@/components/tactical/live/runtime/liveMotionSession"
import {
  BallMotion,
  DEFAULT_BALL_RENDER_CONFIG,
  IDENTITY,
  ballAppearance,
  ballLight,
} from "@/components/tactical/shared/core/ballMotion"

function live(tick: number, y = tick, z = 11): MotionSample {
  return {
    matchId: "demo",
    tick,
    period: 2,
    sequence: tick,
    displayTick: tick,
    halfPitchLength: 52.5,
    halfPitchWidth: 34,
    generation: 0,
    players: [],
    receivedAtMs: tick * 250,
    anchor: true,
    ball: { x: 0, y, z },
  }
}

function archive(sample: MotionSample) {
  const { ball, ...frame } = sample
  return {
    ...frame,
    ballXCentimeters: ball!.x * 100,
    ballYCentimeters: ball!.y * 100,
    ballZCentimeters: ball!.z,
  } as unknown as RealtimeFrame
}

function spinFromStart(
  motion: BallMotion,
  points: MotionSample[],
  progress: number,
  width = 1050,
  height = 680
) {
  motion.cursor(points, 0, 0)(width, height)
  return motion.cursor(points, 0, progress)(width, height)
}

describe("3D ball motion", () => {
  it("softens fast ground rolls and reverses the projected axis at half time", () => {
    const motion = new BallMotion({
      ...DEFAULT_BALL_RENDER_CONFIG,
      rollPixelsPerRadian: 9,
      maxGroundRevPerSec: 1.25,
      rollSpeedThreshold: 40,
    })
    const points = [live(0), live(1, 5)]
    const halfAngle = Math.asin(spinFromStart(motion, points, 0.5)[1])
    expect(halfAngle).toBeGreaterThan(0)
    expect(halfAngle).toBeLessThan((1.25 * 2 * Math.PI * 0.125) / 2)
    expect(motion.cursor(points, 0, 0.5)(525, 340)).toEqual(IDENTITY)
    motion.reset()
    expect(
      Math.asin(spinFromStart(motion, points, 0.5, 525, 340)[1])
    ).toBeGreaterThan(halfAngle / 2)
    const rotated = points.map((p) => ({ ...p, period: 1 }))
    expect(spinFromStart(motion, rotated, 0.5)[1]).toBeCloseTo(
      -Math.sin(halfAngle)
    )
    expect(spinFromStart(motion, points, 1)[1]).toBeCloseTo(
      Math.sin(2 * halfAngle)
    )
  })

  it("preserves slow rolling and smoothly limits fast ground and air rotation", () => {
    const config = {
      ...DEFAULT_BALL_RENDER_CONFIG,
      rollPixelsPerRadian: 9,
      maxGroundRevPerSec: 1.25,
      maxAirRevPerSec: 1,
      rollSpeedThreshold: 40,
    }
    const omega = (distance: number, rise: number) => {
      const points = [live(0), live(1, distance, 11 + rise)]
      const q = spinFromStart(new BallMotion(config), points, 1)
      return (2 * Math.atan2(q[1], q[3])) / 0.25
    }
    expect(omega(0, 0)).toBe(0)
    expect(omega(0.05, 0)).toBeCloseTo(0.5 / (9 * 0.25), 3)
    expect(omega(8, 0)).toBeLessThan(2.5 * Math.PI)
    expect(omega(8, 0)).toBeGreaterThan(omega(2, 0))
    const rates = [100, 200, 300, 400].map((rise) => -omega(1, rise))
    expect(rates[0]).toBeGreaterThan(0)
    expect(rates[3]).toBeLessThan(2 * Math.PI)
    for (let i = 1; i < rates.length; i++) {
      expect(rates[i]).toBeGreaterThan(rates[i - 1])
      if (i > 1)
        expect(rates[i] - rates[i - 1]).toBeLessThan(
          rates[i - 1] - rates[i - 2]
        )
    }
  })

  it("scales air spin with the air spin multiplier", () => {
    const omega = (airSpinMultiplier: number) => {
      const points = [live(0), live(1, 1, 16)]
      const q = spinFromStart(
        new BallMotion({ ...DEFAULT_BALL_RENDER_CONFIG, airSpinMultiplier }),
        points,
        1
      )
      return (2 * Math.atan2(q[1], q[3])) / 0.25
    }
    expect(omega(0)).toBe(0)
    expect(omega(1)).toBeLessThan(0)
    expect(omega(2)).toBeCloseTo(omega(1) * 2, 2)
  })

  it("keeps backspin on descent and waits for a settled landing", () => {
    const motion = new BallMotion()
    const samples = [live(0), live(1, 1, 111), live(2), live(3), live(4)]
    const at = (i: number) => motion.cursor(samples, i, 0)(1050, 680)
    at(0)
    const halfAngle = Math.asin(at(1)[1])
    expect(halfAngle).toBeLessThan(0)
    const landing = at(2)
    expect(landing[1]).toBeCloseTo(Math.sin(2 * halfAngle))
    const settled = at(3)
    expect(settled).toEqual(landing)
    expect(at(4)).not.toEqual(settled)
  })

  it("restarts after gaps, missing data, or a new period", () => {
    const frames = [
      live(0),
      live(1),
      live(5),
      { ...live(6), ball: undefined },
      live(7),
      live(8),
      { ...live(9), period: 3 },
    ]
    const motion = new BallMotion()
    const at = (i: number, t = 0) => motion.cursor(frames, i, t)(1050, 680)
    at(0)
    const beforeGap = at(1)
    expect(beforeGap).not.toEqual(IDENTITY)
    expect(at(1, 0.5)).toEqual(beforeGap)
    expect(at(2)).toEqual(IDENTITY)
    expect(at(4)).toEqual(IDENTITY)
    expect(at(5)).not.toEqual(IDENTITY)
    expect(at(6)).toEqual(IDENTITY)
  })

  it.each([8.4, 9, 10.8])(
    "starts at the flat ball size of %s px and projects the shadow with the configured light",
    (base) => {
      const config = DEFAULT_BALL_RENDER_CONFIG
      const growth = (z: number) => {
        const height = Math.max(0, (z - config.groundCenterCm) / 100)
        return (
          1 +
          Math.min(config.diameterGrowthCapMeters, height) *
            config.diameterGrowthPerMeter
        )
      }
      const light = ballLight(config)
      for (const z of [0, 11]) {
        const ground = ballAppearance(z, 10, base)
        expect(ground.diameter).toBe(base)
        expect(Math.hypot(ground.shadowX, ground.shadowY)).toBe(0)
      }
      const high = ballAppearance(511, 10, base)
      expect(high.diameter).toBeCloseTo(base * growth(511))
      const projection = (5 * 10) / light[2]
      expect(high.shadowX).toBeCloseTo(-projection * light[0])
      expect(high.shadowY).toBeCloseTo(projection * light[1])
      expect(ballAppearance(2200, 10, base).diameter).toBeCloseTo(
        base * growth(2200)
      )
    }
  )

  it("rolls proportionally to pixel travel and applies configuration changes immediately", () => {
    const config = DEFAULT_BALL_RENDER_CONFIG
    const omega = (distance: number) => {
      const points = [live(0), live(1, distance)]
      const q = spinFromStart(new BallMotion(), points, 1)
      return (2 * Math.atan2(q[1], q[3])) / 0.25
    }
    // 0.1 m (1 px on a 10 px/m board) in 0.25 s: omega = (1 px / 0.25 s) / rollPx.
    expect(omega(0.1)).toBeCloseTo(1 / (config.rollPixelsPerRadian * 0.25), 3)

    const motion = new BallMotion()
    const points = [live(0), live(1, 0.5)]
    const before = spinFromStart(motion, points, 0.5)
    motion.setConfig({
      ...config,
      rollPixelsPerRadian: config.rollPixelsPerRadian * 2,
    })
    expect(motion.cursor(points, 0, 0.5)(1050, 680)).toEqual(IDENTITY)
    const after = spinFromStart(motion, points, 0.5)
    expect(Math.asin(after[1])).toBeLessThan(Math.asin(before[1]))

    const session = new LiveMotionSession()
    session.push(points[0])
    session.push(points[1])
    const details = new Map()
    const at = (now: number) =>
      session.sample(now, details).ballRotation!(1050, 680)
    at(0)
    const initial = at(625)
    session.setBallConfig({
      ...config,
      rollPixelsPerRadian: config.rollPixelsPerRadian * 2,
    })
    expect(initial).not.toEqual(IDENTITY)
    expect(at(625)).toEqual(IDENTITY)
    expect(at(700)).not.toEqual(IDENTITY)
  })

  it("only pure-rolls a grounded ball below the horizontal speed limit", () => {
    const config = DEFAULT_BALL_RENDER_CONFIG
    const rotation = (distance: number, cfg = config) => {
      const points = [live(0), live(1, distance)]
      return spinFromStart(new BallMotion(cfg), points, 1)
    }
    // 1 m per 0.25 s = 4 m/s: below the 10 m/s limit, pure forward rolling.
    const slow = rotation(1)
    expect(slow).not.toEqual(IDENTITY)
    expect(slow[1]).toBeGreaterThan(0)
    // 4 m per 0.25 s = 16 m/s: grounded data, but too fast to pure-roll.
    expect(rotation(4)).toEqual(IDENTITY)
    // The threshold is configurable.
    expect(
      rotation(4, { ...config, rollSpeedThreshold: 20 })[1]
    ).toBeGreaterThan(0)
    const motion = new BallMotion()
    const points = [live(0), live(1, 4)]
    expect(spinFromStart(motion, points, 1)).toEqual(IDENTITY)
    motion.setConfig({ ...config, rollSpeedThreshold: 20 })
    expect(spinFromStart(motion, points, 1)[1]).toBeGreaterThan(0)
  })

  it("keeps live rotation continuous through buffer eviction and brief pauses", () => {
    const session = new LiveMotionSession()
    const observations = Array.from({ length: 45 }, (_, i) => live(i, i / 2))
    const details = new Map()
    const step = spinFromStart(new BallMotion(), observations, 1)
    const halfAnglePerTick = Math.atan2(step[1], step[3])
    for (const observation of observations) {
      session.push(observation)
      const result = session.sample(observation.receivedAtMs + 125, details)
      const tick = result.frame!.tick
      const q = result.ballRotation!(1050, 680)
      expect(q[1]).toBeCloseTo(Math.sin(tick * halfAnglePerTick))
    }
    session.sample(44 * 250 + 500, details).ballRotation!(1050, 680)
    const tail = session.sample(44 * 250 + 800, details)
    expect(tail.status).toBe("waiting")
    const before = tail.ballRotation!(1050, 680)
    expect(before[1]).toBeCloseTo(Math.sin(44 * halfAnglePerTick))
    expect(
      session.push({ ...live(45, 22), receivedAtMs: 44 * 250 + 810 })
    ).toBe(true)
    expect(
      session.sample(44 * 250 + 810, details).ballRotation!(1050, 680)
    ).toEqual(before)
  })

  it("starts at the replay seek position and only rolls for subsequent motion", () => {
    const source = new ReplayMotionSource()
    const replay = new ArchiveMotionSession()
    const frames = Array.from({ length: 45 }, (_, i) => archive(live(i, i / 2)))
    const details = new Map()
    const draw = (width = 1050, height = 680) =>
      replay.sample(source.getSnapshot(), details).ballRotation!(width, height)
    source.setFrames(frames)
    source.seek(39.5)
    expect(draw()).toEqual(IDENTITY)
    source.setPlaying(true)
    source.advance(62.5, 1)
    const rolling = draw()
    const points = [live(0), live(1, 0.5)]
    expect(rolling).toEqual(spinFromStart(new BallMotion(), points, 0.25))
    source.seek(39.8)
    expect(draw()).toEqual(IDENTITY)
    source.advance(50, 1)
    expect(draw()).not.toEqual(IDENTITY)
    expect(draw(525, 340)).toEqual(IDENTITY)
    source.advance(62.5, 1)
    expect(draw(525, 340)).not.toEqual(IDENTITY)
  })

  it("accumulates rotation at successive observations in reduced-motion live playback", () => {
    const session = new LiveMotionSession()
    const details = new Map()
    const points = [live(0), live(1, 0.5)]
    const draw = (point: MotionSample) => {
      session.push(point)
      return session.sample(point.receivedAtMs, details, true).ballRotation!(
        1050,
        680
      )
    }
    expect(draw(points[0])).toEqual(IDENTITY)
    expect(draw(points[1])).toEqual(spinFromStart(new BallMotion(), points, 1))
  })
})
