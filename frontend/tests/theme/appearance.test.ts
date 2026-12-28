import { describe, expect, it } from "vitest"

import { createThemeRegistry, getThemePreset } from "../../src/theme/registry"
import { isSchemeLocked, resolveScheme } from "../../src/theme/resolveAppearance"
import {
  APPEARANCE_STORAGE_KEY,
  LEGACY_THEME_STORAGE_KEY,
  loadAppearance,
  parseAppearance,
} from "../../src/theme/storage"
import type { ThemePreset } from "../../src/theme/types"
import { teamColorCacheKey } from "../../src/lib/teamColors"

const fm = getThemePreset("fm")
const opta = getThemePreset("opta-inspired")
const sofascore = getThemePreset("sofascore-inspired")
const wyscout = getThemePreset("wyscout-inspired")

describe("appearance resolution", () => {
  it.each([
    ["light", "dark", fm, "light"],
    ["dark", "light", fm, "dark"],
    ["system", "light", fm, "light"],
    ["system", "dark", fm, "dark"],
    ["light", "light", opta, "light"],
    ["dark", "light", opta, "dark"],
    ["light", "dark", sofascore, "light"],
    ["dark", "light", sofascore, "dark"],
    ["dark", "dark", wyscout, "light"],
  ] as const)("resolves %s with a %s system", (preference, system, preset, expected) => {
    expect(resolveScheme(preference, system, preset)).toBe(expected)
  })

  it("locks only single-scheme presets without changing the preference", () => {
    const preference = "light" as const
    expect(isSchemeLocked(opta)).toBe(false)
    expect(isSchemeLocked(wyscout)).toBe(true)
    expect(resolveScheme("dark", "dark", wyscout)).toBe("light")
    expect(resolveScheme(preference, "dark", fm)).toBe("light")
  })
})

describe("appearance persistence", () => {
  it("recovers invalid fields independently", () => {
    expect(parseAppearance(JSON.stringify({
      presetId: "missing",
      schemePreference: "light",
      colorVision: "invalid",
      contrast: "high",
    }))).toEqual({
      presetId: "fm",
      schemePreference: "light",
      colorVision: "standard",
      contrast: "high",
    })
  })

  it("recovers malformed JSON", () => {
    expect(parseAppearance("{" ).presetId).toBe("fm")
  })

  it("migrates and removes the legacy key", () => {
    const values = new Map([[LEGACY_THEME_STORAGE_KEY, "light"]])
    const storage: Storage = {
      get length() { return values.size },
      clear: () => values.clear(),
      key: (index) => Array.from(values.keys())[index] ?? null,
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => { values.set(key, value) },
      removeItem: (key) => { values.delete(key) },
    }
    expect(loadAppearance(storage).schemePreference).toBe("light")
    expect(values.has(LEGACY_THEME_STORAGE_KEY)).toBe(false)
    expect(values.has(APPEARANCE_STORAGE_KEY)).toBe(true)
  })
})

describe("theme registry", () => {
  it("registers inspired presets with their supported schemes", () => {
    expect(getThemePreset("opta-inspired").supportedSchemes).toEqual(["light", "dark"])
    expect(getThemePreset("sofascore-inspired").supportedSchemes).toEqual(["light", "dark"])
    expect(getThemePreset("sofascore-inspired").defaultScheme).toBe("light")

    expect(getThemePreset("wyscout-inspired").supportedSchemes).toEqual(["light"])
    expect(fm.teamColorMode).toBe("source")
    for (const preset of [opta, sofascore, wyscout]) expect(preset.teamColorMode).toBe("fixed")

  })

  it("registers both color schemes for Paper", () => {
    const id = "jonukas-paper"
    const preset = getThemePreset(id)
    expect(preset.id).toBe(id)
    expect(preset.supportedSchemes).toEqual(["light", "dark"])
    expect(preset.teamColorMode).toBe("source")
    expect(isSchemeLocked(preset)).toBe(false)
    expect(resolveScheme("system", "light", preset)).toBe("light")
    expect(resolveScheme("system", "dark", preset)).toBe("dark")
    expect(parseAppearance(JSON.stringify({ presetId: id })).presetId).toBe(id)
  })

  it("migrates saved Wood settings to Paper", () => {
    expect(parseAppearance(JSON.stringify({ presetId: "jonukas-wood", schemePreference: "dark" })))
      .toMatchObject({ presetId: "jonukas-paper", schemePreference: "dark" })
  })

  it("rejects duplicate ids", () => {
    const preset: ThemePreset = {
      ...fm,
    }
    expect(() => createThemeRegistry([preset, preset])).toThrow(/Duplicate/)
  })
})

describe("team color cache", () => {
  it("keys derived colors by every appearance dimension", () => {
    expect(teamColorCacheKey({
      presetId: "opta-inspired",
      resolvedScheme: "dark",
      colorVision: "colorblind",
    })).toBe("opta-inspired:dark:colorblind:normal")
    expect(teamColorCacheKey({
      presetId: "opta-inspired",
      resolvedScheme: "dark",
      colorVision: "colorblind",
      contrast: "high",
    })).toBe("opta-inspired:dark:colorblind:high")
  })
})
