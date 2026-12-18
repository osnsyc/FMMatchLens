import { expect, it } from "vitest"
import { visiblePlayerFinances } from "@/lib/playerFinances"

const player = {
  profile: { guideValueGbp: 18_250_000, weeklyWage: 39_750 },
  transferValueText: "£1450万 - £2500万",
  weeklyWageText: "£3.5万 - £4.35万周薪",
}

it("uses compact transfer values and exact wages in Full, and game text in Game Rules", () => {
  expect(visiblePlayerFinances(player, "all", "en-GB")).toEqual({
    transferValue: "£18.3M",
    wage: "£39,750",
  })
  expect(visiblePlayerFinances(player, "game", "en-GB")).toEqual({
    transferValue: player.transferValueText,
    wage: player.weeklyWageText,
  })
})

it.each([
  [950, "£950"],
  [32_000, "£32K"],
  [32_450, "£32.5K"],
  [999_950, "£1M"],
  [30_000_000, "£30M"],
  [30_250_000, "£30.3M"],
])("formats a Full transfer value of %i as %s", (guideValueGbp, expected) => {
  expect(visiblePlayerFinances({ profile: { guideValueGbp } }, "all", "en-GB").transferValue).toBe(expected)
})

it("keeps game statuses and leaves amounts missing when the selected source is unavailable", () => {
  expect(visiblePlayerFinances({ profile: player.profile }, "game", "en-GB")).toEqual({})
  expect(visiblePlayerFinances({ transferValueText: "Not for Sale", weeklyWageText: "N/A" }, "all", "en-GB")).toEqual({})
  expect(visiblePlayerFinances({ ...player, transferValueText: "Not for Sale", weeklyWageText: "N/A" }, "game", "en-GB"))
    .toEqual({ transferValue: "Not for Sale", wage: "N/A" })
})
