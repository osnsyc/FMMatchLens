import { describe, expect, it } from "vitest"
import {
  attributeDifference,
  formatAttributeBounds,
  scoutingBounds,
  visiblePlayerAttribute,
} from "@/lib/playerAttributes"
import type { MatchPlayer } from "@/types/match"

const bounds = (min: number, max = min) => ({ min, max })

describe("player attribute visibility", () => {
  const player: MatchPlayer = {
    id: 1,
    name: "Player",
    team: "home",
    isOnPitch: true,
    stats: { goals: 0, assists: 0 },
    attributes: { technical: {}, mental: { "Off The Ball": 75 }, physical: {}, goalkeeping: {} },
    attributeRanges: { Movement: { min: 10, max: 17, lowerReceived: true, upperReceived: true } },
  }

  it("uses exact values in Full and only game observations in Game Rules", () => {
    expect(visiblePlayerAttribute(player, "Off The Ball", "all")).toEqual(bounds(15))
    expect(visiblePlayerAttribute(player, "Off The Ball", "game")).toEqual(bounds(10, 17))
    expect(visiblePlayerAttribute({ ...player, attributeRanges: undefined }, "Off The Ball", "game")).toBeUndefined()
    expect(visiblePlayerAttribute({ ...player, attributes: undefined }, "Off The Ball", "all")).toBeUndefined()
  })

  it("formats exact, ranged and incomplete observations", () => {
    expect(formatAttributeBounds(bounds(10, 17))).toBe("10–17")
    expect(formatAttributeBounds(bounds(17))).toBe("17")
    expect(formatAttributeBounds({ min: null, max: 17 })).toBe("?–17")
    expect(attributeDifference({ min: null, max: 17 }, bounds(10))).toBeUndefined()
  })
})

describe("attribute difference bars", () => {
  it("uses the full possible range for unscouted attributes", () => {
    expect(formatAttributeBounds()).toBe("-")
    expect(attributeDifference(scoutingBounds(), bounds(7))).toEqual({
      left: { certain: 0, possible: 13 },
      right: { certain: 0, possible: 7 },
    })
  })

  it.each([
    [bounds(12, 13), bounds(10), [2, 3], [0, 0]],
    [bounds(13, 16), bounds(10), [3, 6], [0, 0]],
    [bounds(9, 12), bounds(10), [0, 2], [0, 1]],
    [bounds(9, 12), bounds(10, 15), [0, 2], [0, 6]],
    [bounds(10), bounds(13, 16), [0, 0], [3, 6]],
  ])("splits guaranteed and possible leads for %j and %j", (left, right, leftLead, rightLead) => {
    expect(attributeDifference(left, right)).toEqual({
      left: { certain: leftLead[0], possible: leftLead[1] },
      right: { certain: rightLead[0], possible: rightLead[1] },
    })
  })
})
