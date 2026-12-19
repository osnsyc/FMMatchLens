import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { selectTeamDisplayColors, selectTeamThemeColors } from "../../src/lib/teamColors"

beforeEach(() => {
  const context = {
    fillStyle: "#000000",
    clearRect() {},
    fillRect() {},
    getImageData() {
      const value = Number.parseInt(this.fillStyle.slice(1), 16)
      return { data: [value >>> 16, (value >>> 8) & 255, value & 255, 255] }
    },
  }
  vi.stubGlobal("document", {
    documentElement: {},
    body: { appendChild() {} },
    createElement: (tag: string) => tag === "canvas"
      ? { getContext: () => context }
      : { style: {}, remove() {} },
  })
  vi.stubGlobal("getComputedStyle", () => ({
    backgroundColor: "#FFFFFF",
    color: "#FFFFFF",
    getPropertyValue: (name: string) => name.includes("fallback") ? "#880000" : "#FFFFFF",
  }))
})

afterEach(() => vi.unstubAllGlobals())

const appearance = { presetId: "fm", resolvedScheme: "light", colorVision: "standard" } as const
const away = { backgroundColour: 0xff000088 }

describe("shirt background team colors", () => {
  it.each(["source", "fixed"] as const)("uses the accessible palette in %s mode without changing kit data", (teamColorMode) => {
    const home = Object.freeze({ shirtBackgroundColor: 0xffcc0000 })
    const visitor = Object.freeze({ shirtBackgroundColor: 0xff008000 })
    const base = { ...appearance, teamColorMode }
    let palette = { home: "#003E73", away: "#903500" }
    vi.stubGlobal("getComputedStyle", () => ({
      getPropertyValue: (name: string) => name === "--viz-home-fallback" ? palette.home
        : name === "--viz-away-fallback" ? palette.away : "#FFFFFF",
    }))
    const normal = selectTeamDisplayColors(home, visitor, base)
    const colorblind = { ...base, colorVision: "colorblind" as const }
    expect(selectTeamDisplayColors(home, visitor, colorblind)).toEqual(palette)
    expect(selectTeamDisplayColors(home, visitor, { ...colorblind, contrast: "high" })).toEqual(palette)
    palette = { home: "#003F85", away: "#930039" }
    expect(selectTeamDisplayColors(home, visitor, { ...base, contrast: "high" })).toEqual(palette)
    palette = { home: "#003E73", away: "#903500" }
    expect(selectTeamDisplayColors(home, visitor, base)).toEqual(normal)
    if (teamColorMode === "source") expect(normal).toEqual({ home: "#CC0000", away: "#008000" })
  })

  it("reads fixed colors from the active CSS palette and invalidates them when only CSS changes", () => {
    let home = "#6327c6"
    let away = "#dc3a44"
    vi.stubGlobal("getComputedStyle", () => ({
      getPropertyValue: (name: string) => name === "--viz-home-fallback" ? home
        : name === "--viz-away-fallback" ? away : "#FFFFFF",
    }))
    const fixed = { ...appearance, teamColorMode: "fixed" as const }
    expect(selectTeamDisplayColors({ backgroundColour: 0x112233 }, { backgroundColour: 0xfefefe }, fixed))
      .toEqual({ home: "#6327C6", away: "#DC3A44" })
    home = "#9b73ed"
    away = "#226688"
    expect(selectTeamDisplayColors(undefined, undefined, fixed))
      .toEqual({ home: "#9B73ED", away: "#226688" })
  })

  it("selects the same colours live and in 2.9 archives that omit live-only icon colours", () => {
    const saved = { shirtBackgroundColor: 0xffaa0000, backgroundColour: 0xff000000 }
    expect(selectTeamDisplayColors({ ...saved, iconBackgroundColor: 0xff008800 }, away, appearance))
      .toEqual(selectTeamDisplayColors(saved, away, appearance))
  })
  it("retains the legacy icon-background fallback and refreshes its cache on changes", () => {
    const home = { iconBackgroundColor: 0xffaa0000, backgroundColour: 0xff000000 }
    expect(selectTeamDisplayColors(home, away, appearance).home).toBe("#AA0000")
    expect(selectTeamDisplayColors({ ...home, iconBackgroundColor: 0xff008800 }, away, appearance).home).toBe("#008800")
  })
  it("prefers readable shirt background over club colors in both selection paths", () => {
    const home = { shirtBackgroundColor: 0xffbb0000, backgroundColour: 0xff000000 }
    expect(selectTeamDisplayColors(home, away, appearance).home).toBe("#BB0000")
    expect(selectTeamThemeColors(home, away).home).toEqual({ light: "#BB0000", dark: "#BB0000" })
  })

  it("invalidates cached display colors when only the shirt background changes", () => {
    const source = { shirtBackgroundColor: 0xffaa0000, backgroundColour: 0xff000000 }
    expect(selectTeamDisplayColors(source, away, appearance).home).toBe("#AA0000")
    expect(selectTeamDisplayColors({ ...source, shirtBackgroundColor: 0xff008800 }, away, appearance).home).toBe("#008800")
  })

  it("falls back when shirt background is missing or invalid and excludes spare colors", () => {
    for (const shirtBackgroundColor of [undefined, 0, Number.NaN]) {
      expect(selectTeamDisplayColors({
        shirtBackgroundColor,
        backgroundColour: 0xff990000,
        iconForegroundColor: 0xff000000,
        goalkeeperShirtBackgroundColor: 0xff004400,
      }, away, appearance).home).toBe("#990000")
    }
  })

  it("retains readability and team separation constraints", () => {
    expect(selectTeamDisplayColors({ shirtBackgroundColor: 0xffffffff, backgroundColour: 0xff990000 }, away, appearance).home).toBe("#990000")
    expect(selectTeamDisplayColors({ shirtBackgroundColor: 0xff000088, backgroundColour: 0xff990000 }, away, appearance).home).toBe("#990000")
  })
})
