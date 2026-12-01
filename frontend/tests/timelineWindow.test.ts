import { describe, expect, it } from "vitest"
import { timelineWindow } from "@/components/tactical/tacticalScene"

describe("tactical timeline window", () => {
  it("covers every visible row in an 1800-event match while mounting at most 50", () => {
    for (let first = 0; first < 1800; first++) {
      const { start, end } = timelineWindow(1800, first)
      expect(end - start).toBeLessThanOrEqual(50)
      expect(start).toBeGreaterThanOrEqual(0)
      expect(start).toBeLessThanOrEqual(first)
      expect(end).toBeGreaterThanOrEqual(Math.min(1800, first + 30))
      expect(end).toBeLessThanOrEqual(1800)
    }
  })
  it("clamps stale scroll positions after the event list shrinks or clears", () => {
    expect(timelineWindow(12, 1700)).toEqual({ start: 0, end: 12 })
    expect(timelineWindow(0, 1700)).toEqual({ start: 0, end: 0 })
  })
  it("keeps ten buffer rows before and after the visible range", () => {
    expect(timelineWindow(1800, 100)).toEqual({ start: 90, end: 140 })
  })
})
