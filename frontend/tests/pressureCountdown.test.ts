import { afterEach, describe, expect, it, vi } from "vitest"
import { Container, Graphics, Text, Texture } from "pixi.js"
import {
  countdownScale,
  countdownPlacement,
} from "@/components/tactical/shared/renderer/PressureCountdownRenderer"
import { MotionRenderer } from "@/components/tactical/shared/renderer/MotionRenderer"
import type { TacticalMotionFrame } from "@/components/tactical/shared/core/types"
import { interpolateMotionFrame } from "@/components/tactical/shared/core/interpolation"
import * as impact from "@/components/tactical/shared/core/pressureStats"

describe("pressure countdown scale and layout", () => {
  it.each([
    [3, 360, "loose"],
    [2.4, 288, "loose"],
    [2, 240, "loose"],
    [1.5, 180, "middle"],
    [1, 120, "middle"],
    [0.7, 84, "close"],
    [0.5, 60, "close"],
    [0.2, 24, "urgent"],
  ] as const)("maps %d seconds to %d degrees", (seconds, degrees, band) => {
    const scale = countdownScale(seconds)
    expect(scale.fraction * 360).toBeCloseTo(degrees)
    expect(scale.band).toBe(band)
  })
  it("keeps contact, sub-tenths and rounded thresholds distinct", () => {
    expect(countdownScale(0).label).toBe("0.0 s")
    expect(countdownScale(0.09).label).toBe("<0.1 s")
    expect(countdownScale(0.99)).toMatchObject({
      label: "1.0 s",
      band: "close",
    })
  })
  it("uses bottom, right or left and gives way to obstructions near an edge", () => {
    const label = { width: 42, height: 18 }
    const center = { x: 80, y: 45 }
    const bottom = countdownPlacement(center, 11, label, 180, 100, [])!
    expect(bottom.y).toBe(59)
    const right = countdownPlacement(center, 11, label, 180, 100, [bottom])!
    expect(right.x).toBe(94)
    const left = countdownPlacement(center, 11, label, 180, 100, [
      bottom,
      right,
    ])!
    expect(left.x).toBe(24)
    expect(
      countdownPlacement(center, 11, label, 180, 100, [bottom, right, left])
    ).toBeUndefined()
    expect(
      countdownPlacement({ x: 4, y: 99 }, 11, label, 180, 100, [])
    ).toBeUndefined()
  })
})

const sample: TacticalMotionFrame = {
  tick: 1,
  observation: { matchId: "test", period: 1, executedStage: 1 },
  pitchDimensions: { length: 100, width: 60 },
  ballHolderPlayerId: 1,
  players: [
    {
      playerId: 1,
      team: "home",
      x: 50,
      y: 50,
      velocityXPerTick: 0,
      velocityYPerTick: 0,
      positionMeters: { x: 50, y: 30 },
      velocity: { x: 2, y: 0 },
    },
    {
      playerId: 2,
      team: "away",
      shirtNumber: 7,
      x: 55,
      y: 50,
      velocityXPerTick: 0,
      velocityYPerTick: 0,
      positionMeters: { x: 55, y: 30 },
      velocity: { x: -5, y: 0 },
    },
  ],
}
const appearance = {
  home: 1,
  away: 2,
  foreground: 3,
  pressure: {
    urgent: 4,
    close: 5,
    middle: 6,
    loose: 7,
    track: 8,
    text: 9,
    fontFamily: ["monospace"],
  },
}
describe("demand-rendered pressure layer", () => {
  afterEach(() => vi.restoreAllMocks())
  it("clears labels, geometry and hit testing for missing or out-of-range countdowns", () => {
    vi.spyOn(Text.prototype, "width", "get").mockReturnValue(44)
    vi.spyOn(Text.prototype, "height", "get").mockReturnValue(14)
    const motion = new MotionRenderer(800, 480, Texture.EMPTY, appearance)
    motion.renderFrame(sample, 0)
    motion.setPressureEnabled(true)
    const geometry = motion.container.children[0] as Graphics
    const labels = motion.container.children.at(-1) as Container
    for (const defender of [
      { ...sample.players[1], velocity: undefined },
      { ...sample.players[1], positionMeters: { x: 80, y: 30 } },
    ]) {
      motion.renderFrame(sample, 0)
      expect(labels.visible).toBe(true)
      expect(motion.selectPressure(400, 240)).toBe(true)
      motion.renderFrame({ ...sample, tick: 2, players: [sample.players[0], defender] }, 10)
      expect(labels.visible).toBe(false)
      expect(geometry.context.instructions).toHaveLength(0)
      expect(motion.selectPressure(400, 240)).toBe(false)
    }
    motion.destroy()
  })
  it("reuses real Pixi objects, follows the player and never derives TTI from the animation clock", () => {
    // Pixi needs a canvas for text metrics only. Use fixed metrics in Node.
    vi.spyOn(Text.prototype, "width", "get").mockReturnValue(44)
    vi.spyOn(Text.prototype, "height", "get").mockReturnValue(14)
    const calculate = vi.spyOn(impact, "frameImpact")
    const motion = new MotionRenderer(800, 480, Texture.EMPTY, appearance)
    const next = {
      ...sample,
      tick: 2,
      players: [{ ...sample.players[0], x: 51 }, sample.players[1]],
    }
    motion.renderFrame(sample, 0)
    expect(calculate).not.toHaveBeenCalled()
    motion.setPressureEnabled(true)
    const geometry = motion.container.children[0] as Graphics
    const labels = motion.container.children.at(-1) as Container
    expect(labels.children).toHaveLength(1)
    const label = labels.children[0] as Text
    expect(label.text).toBe("0.5 s")
    expect(label.x).toBe(400)
    // No line from the pitch origin to the first arc.
    expect(geometry.getLocalBounds().minX).toBeGreaterThan(380)
    expect(geometry.getLocalBounds().minY).toBeGreaterThan(220)
    for (const t of [0.1, 0.2, 0.5])
      motion.renderFrame(interpolateMotionFrame(sample, next, t), t * 1000)
    expect(label.x).toBe(404)
    expect(calculate).toHaveBeenCalledTimes(1)
    expect(motion.selectPressure(404, 240)).toBe(true)
    expect(label.text).toContain("#7  <1s ×1")
    expect(motion.selectPressure(404, 240)).toBe(true)
    expect(label.text).toBe("0.5 s")
    motion.renderFrame(sample, 800, undefined, true)
    expect(label.text).toContain("#7")
    motion.resize(600, 360)
    expect(label.x).toBe(300)
    motion.updateAppearance({
      ...appearance,
      pressure: { ...appearance.pressure, text: 123 },
    })
    expect(label.style.fill).toBe(123)
    motion.renderFrame({ ...sample, ballHolderPlayerId: undefined }, 801)
    expect(labels.visible).toBe(false)
    expect(geometry.context.instructions).toHaveLength(0)
    motion.renderFrame(sample, 802)
    for (let i = 0; i < 10; i++) {
      motion.setPressureEnabled(false)
      expect(labels.visible).toBe(false)
      motion.setPressureEnabled(true)
      expect(labels.visible).toBe(true)
      expect(motion.container.children.at(-1)).toBe(labels)
    }
    motion.clearPressure()
    motion.resize(800, 480)
    expect(labels.visible).toBe(false)
    motion.destroy()
    expect(label.destroyed && geometry.destroyed).toBe(true)
  })
})
