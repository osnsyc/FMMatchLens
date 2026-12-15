import { expect, it } from "vitest"
import { decodeFramePage } from "@/api/analysis"
import { dashboard } from "@/api/v1Client"
import type { Frame } from "@/api/v1.types"

const team = {
  status: "complete",
  processing: null,
  command: null,
  personalOpposition: null,
  positionOpposition: null,
  players: [],
}
const tactics = {
  revision: "7",
  observedTick: 1,
  capturedUnixMilliseconds: "1000",
  home: team,
  away: team,
}
function page(rows: Frame[]) {
  return decodeFramePage(dashboard<Frame[]>(rows))
}
it("restores tactical references without mutating the wire rows and preserves rating tails", () => {
  const baseline = { matchId: "m", tick: 1, tactics, players: [] }
  const tail = {
    matchId: "m",
    tick: 2,
    tacticsUnchangedFrom: "7",
    players: [
      { ratingInputs: { ratingEventsCommonLength: 1, ratingEventsTail: [] } },
    ],
  }
  const decoded = page([
    { frameRevision: "1", frame: baseline },
    { frameRevision: "2", frame: tail },
  ])
  expect(decoded[0].tactics?.revision).toBe(7)
  expect(decoded[1].tactics).toBe(decoded[0].tactics)
  expect(tail).not.toHaveProperty("tactics")
  expect(decoded[1].players[0].ratingInputs?.ratingEventsCommonLength).toBe(1)
  expect(
    page([{ frameRevision: "3", frame: { ...baseline, tick: 3 } }])[0].tactics
      ?.revision
  ).toBe(7)
})
it("does not inherit tactics across pages, matches, removals or legacy formations", () => {
  const baseline = {
    frameRevision: "1",
    frame: { matchId: "m", tactics, players: [] },
  }
  const delta = {
    frameRevision: "2",
    frame: { matchId: "m", tacticsUnchangedFrom: "7", players: [] },
  }
  expect(() => page([delta])).toThrow("Missing tactical baseline")
  expect(() =>
    page([baseline, { ...delta, frame: { ...delta.frame, matchId: "other" } }])
  ).toThrow()
  expect(() =>
    page([
      baseline,
      { frameRevision: "2", frame: { matchId: "m", tactics: null } },
      delta,
    ])
  ).toThrow()
  expect(
    page([
      baseline,
      { ...delta, frame: { ...delta.frame, legacyFormation: true } },
    ])[1].tactics
  ).toBeUndefined()
  expect(() => page([{ frameRevision: "1", frame: { patch: [] } }])).toThrow()
})
