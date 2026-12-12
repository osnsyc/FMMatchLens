import { expect, it } from "vitest"
import { mergePreferences } from "@/api/libraryPreferences"

it("merges old and new favorite keys once, keeping the most recent timestamp", () => {
  const item = {
    id: "a-1",
    legacyRef: "match-3",
    databaseRef: "archive-8",
    lastViewedAt: "12",
    favorite: false,
  }
  const saved = {
    favorites: { "match-3": true, "archive-8": true },
    viewed: { "match-3": 14, "archive-8": 13 },
  }
  expect(mergePreferences(item, saved, new Set()).change).toEqual({
    id: "a-1",
    favorite: true,
    viewed: "14",
  })
  expect(mergePreferences(item, saved, new Set(["a-1"])).favorite).toBe(false)
  expect(
    mergePreferences({ ...item, databaseRef: null }, saved, new Set()).favorite
  ).toBe(true)
  expect(saved.favorites["match-3"]).toBe(true)
})
