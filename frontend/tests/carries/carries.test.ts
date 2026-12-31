import { it, expect } from "vitest"
import { CarryTracker, carryEvent, type TrackingSample } from "@/api/carries"
import { frame } from "../replay/replayTestFixtures"

function sample(
  tick: number,
  x: number,
  y: number,
  holder: number | undefined = 101,
  period = 1
): TrackingSample {
  const f = frame(tick)
  f.executedStage = 1
  Object.assign(f.players[0], { x, y })
  return { frame: f, period, x, y, holder: holder || undefined, possessionTeam: "home" }
}

it.each([
  [5, 0],
  [0, -5],
  [0, 5],
])("captures all movement directions exactly once (%i, %i)", (x, y) => {
  const tracker = new CarryTracker()
  tracker.append(sample(1, 0, 0))
  tracker.append(sample(2, x / 2, y / 2))
  expect(tracker.append(sample(3, x, y))).toHaveLength(0)
  expect(carryEvent(tracker.append(sample(4, x, y, 102))[0])).toMatchObject({
    team: "home",
    playerId: 101,
    startTick: 1,
    endTick: 3,
    start: { x: 0, y: 0 },
    end: { x, y },
    distance: 5,
  })
  expect(tracker.append()).toHaveLength(1)
  expect(tracker.append()).toHaveLength(0)
})
it("bridges one empty tick and restores the partial run after seeking", () => {
  const tracker = new CarryTracker()
  tracker.append(sample(1, 0, 0))
  tracker.append(sample(2, 2.5, 0, 0))
  const state = tracker.exportState()
  tracker.append(sample(3, 5, 0))
  const event = carryEvent(tracker.active)
  expect(event?.distance).toBe(5)
  tracker.restoreState(state)
  tracker.append(sample(3, 5, 0))
  expect(carryEvent(tracker.active)).toEqual(event)
})
it("rejects short movement, teleports, missing frames, stoppages and switches of ends", () => {
  for (const second of [
    sample(2, 2, 0),
    sample(2, 10, 0),
    sample(3, 4, 0),
    sample(2, 3, 0, 101, 2),
    undefined,
  ]) {
    const tracker = new CarryTracker()
    tracker.append(sample(1, 0, 0))
    tracker.append(second)
    expect(carryEvent(tracker.active)).toBeUndefined()
  }
})

it("splits a run when an unassigned tick is missing ball coordinates", () => {
  const tracker = new CarryTracker()
  tracker.append(sample(1, 0, 0))
  tracker.append(sample(2, NaN, 0, 0))
  tracker.append(sample(3, 4, 0))
  expect(carryEvent(tracker.active)).toBeUndefined()
})

it.each([2, 3, 4, 5, null, undefined])("closes a carry on a tick with stage %s", (stage) => {
  const tracker = new CarryTracker()
  tracker.append(sample(1, 0, 0))
  tracker.append(sample(2, 3, 0))
  tracker.append(sample(3, 5, 0))
  const stopped = sample(4, 6, 0)
  stopped.frame.executedStage = stage
  expect(carryEvent(tracker.append(stopped)[0])?.endTick).toBe(3)
  expect(tracker.active).toBeUndefined()
  tracker.append(sample(5, 7, 0))
  expect(tracker.active?.start.frame.tick).toBe(5)
})

it("uses future raw holders one tick away without chaining inferred holders", () => {
  const tracker = new CarryTracker()
  tracker.append(sample(1, 0, 0))
  tracker.append(sample(2, 1, 0, 0))
  expect(tracker.active?.end.frame.tick).toBe(2)
  tracker.append(sample(3, 2, 0, 0))
  const closed = tracker.append(sample(4, 3, 0, 0))
  expect(closed[0]?.end.frame.tick).toBe(2)
  tracker.append(sample(5, 4, 0, 0))
  tracker.append(sample(6, 5, 0, 0))
  expect(tracker.active).toBeUndefined()
  tracker.append(sample(7, 6, 0))
  expect(tracker.active?.start.frame.tick).toBe(6)
})

it("interpolates tick 201 between raw samples at 200 and 202, leaving a longer gap intact", () => {
  const checkedSamples = new Map<number, number>()
  const tracker = new CarryTracker(({ frame, x }) => {
    checkedSamples.set(frame.tick, x)
    return false
  })
  tracker.append(sample(200, 0, 0))
  tracker.append(sample(202, 6, 0))
  const closed = tracker.append(sample(205, 12, 0))
  expect([...checkedSamples.keys()].sort((a, b) => a - b)).toEqual([200, 201, 202, 205])
  expect(checkedSamples.get(201)).toBe(3)
  expect(carryEvent(closed[0])).toMatchObject({ startTick: 200, endTick: 202, distance: 6 })
  expect(tracker.active?.start.frame.tick).toBe(205)
})

it("prefers the earlier holder on a tie and the later holder when it is nearer", () => {
  const tracker = new CarryTracker()
  tracker.append(sample(1, 0, 0))
  tracker.append(sample(2, 1, 0, 0))
  expect(tracker.active?.end.frame.tick).toBe(2)
  expect(tracker.active?.player.playerId).toBe(101)
  tracker.append(sample(3, 2, 0, 0))
  tracker.append(sample(4, 3, 0, 102))
  expect(tracker.active?.start.frame.tick).toBe(3)
  expect(tracker.active?.player.playerId).toBe(102)
  tracker.append(sample(5, 4, 0, 0))
  const closed = tracker.append(sample(6, 5, 0, 101))
  expect(closed[0]?.end.frame.tick).toBe(5)
  expect(closed[0]?.player.playerId).toBe(102)
})

it("requires the holder to be on the possession side and never fills across an unknown side", () => {
  const tracker = new CarryTracker()
  tracker.append({ ...sample(1, 0, 0), possessionTeam: "away" })
  expect(tracker.active).toBeUndefined()
  tracker.append(sample(2, 0, 0))
  tracker.append({ ...sample(3, 2, 0, 0), possessionTeam: undefined })
  tracker.append(sample(4, 3, 0))
  tracker.append(sample(5, 6, 0))
  expect(tracker.active?.start.frame.tick).toBe(4)
  expect(tracker.active?.end.x).toBe(6)
  expect(carryEvent(tracker.active)).toBeUndefined()
})
