import { expect, it } from "vitest"
import { decodeFramePage } from "@/api/analysis"

it("preserves null, removals, lineup changes, event revisions and independent baselines", () => {
  const first = { tick: 1, tactics: { role: "old" }, legacyFormation: true, players: [{ rating: 7 }], events: [] }
  const rows = decodeFramePage([
    { frameRevision: "1", frame: first },
    { frameRevision: "2", frame: { baseRevision: "1", patch: [
      [["tick"], 2], [["tactics"], null], [["legacyFormation"]], [["players", 0, "rating"], 8],
      [["events"], [{ revision: 1 }]],
    ] } },
    { frameRevision: "3", frame: { baseRevision: "2", patch: [
      [["players"], [{ rating: 9 }, { rating: 7 }]], [["events", 0, "revision"], 2],
    ] } },
  ])
  expect(first.players[0].rating).toBe(7)
  expect(rows[1]).toEqual({ tick: 2, tactics: null, players: [{ rating: 8 }], events: [{ revision: 1 }] })
  expect(rows[2].players).toHaveLength(2)
  expect(decodeFramePage([{ frameRevision: "3", frame: rows[2] }])).toEqual([rows[2]])
})

it("rejects missing baselines and invalid paths", () => {
  const change = { frameRevision: "2", frame: { baseRevision: "1", patch: [[["__proto__", "value"], 1]] } }
  expect(() => decodeFramePage([change])).toThrow()
  expect(() => decodeFramePage([{ frameRevision: "1", frame: {} }, change])).toThrow()
})

it("reconstructs the cross-language analysis vector", async () => {
  const { before, after, delta } = await import("./fixtures/analysis-v1.json")
  expect(decodeFramePage([
    { frameRevision: "1", frame: before }, { frameRevision: "2", frame: delta },
  ])[1]).toEqual(after)
})
