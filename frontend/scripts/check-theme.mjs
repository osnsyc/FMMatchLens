import { readFileSync, readdirSync } from "node:fs"
import { extname, join, relative } from "node:path"
import { fileURLToPath } from "node:url"

const root = new URL("../", import.meta.url)
const sourceRoot = fileURLToPath(new URL("../src/", import.meta.url))
const required = JSON.parse(
  read("src/theme/contract.ts").match(/requiredThemeTokens = (\[[\s\S]*?\]) as const/)[1].replace(/,\s*\]/g, "]")
)
const presets = [
  ["fm/light", "src/styles/themes/fm.css", ':root[data-preset="fm"][data-scheme="light"]'],
  ["fm/dark", "src/styles/themes/fm.css", ':root[data-preset="fm"][data-scheme="dark"]'],
  ["opta-inspired/light", "src/styles/themes/opta-inspired.css", ':root[data-preset="opta-inspired"][data-scheme="light"]'],
  ["opta-inspired/dark", "src/styles/themes/opta-inspired.css", ':root[data-preset="opta-inspired"][data-scheme="dark"]'],
  ["sofascore-inspired/light", "src/styles/themes/sofascore-inspired.css", ':root[data-preset="sofascore-inspired"][data-scheme="light"]'],
  ["sofascore-inspired/dark", "src/styles/themes/sofascore-inspired.css", ':root[data-preset="sofascore-inspired"][data-scheme="dark"]'],
  ["wyscout-inspired", "src/styles/themes/wyscout-inspired.css", ':root[data-preset="wyscout-inspired"]'],
  ["jonukas-paper/light", "src/styles/themes/jonukas.css", ':root[data-preset="jonukas-paper"][data-scheme="light"]'],
  ["jonukas-paper/dark", "src/styles/themes/jonukas.css", ':root[data-preset="jonukas-paper"][data-scheme="dark"]'],
]
const knownPresetIds = new Set(["fm", "opta-inspired", "sofascore-inspired", "wyscout-inspired", "jonukas-paper"])
const failures = []

function read(path) {
  return readFileSync(new URL(path, root), "utf8")
}

function declarations(block) {
  return new Map([...block.matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)].map((match) => [match[1], match[2].trim()]))
}

function selectorBlock(css, selector) {
  const start = css.indexOf(selector)
  if (start < 0) return ""
  const open = css.indexOf("{", start)
  const close = css.indexOf("\n}", open)
  return css.slice(open + 1, close)
}

function rgb(hex) {
  const match = hex.match(/^#([0-9a-f]{6})$/i)
  if (!match) return null
  const value = Number.parseInt(match[1], 16)
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255]
}

function luminance(color) {
  const channels = color.map((value) => {
    const channel = value / 255
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]
}

function contrast(left, right) {
  const values = [luminance(left), luminance(right)].sort((a, b) => b - a)
  return (values[0] + 0.05) / (values[1] + 0.05)
}

const accessibility = read("src/styles/themes/accessibility.css")

// These overrides are opaque sRGB by design. Treat a missing or unresolved
// colour as a failure rather than silently skipping a contrast check.
function checkAccessibility(name, scheme, base) {
  const overrides = (selector) =>
    declarations(selectorBlock(accessibility, `:root${selector}[data-scheme="${scheme}"]`))
  const high = overrides('[data-contrast="high"]')
  const colorblind = overrides('[data-color-vision="colorblind"]')
  const scales = overrides(':is([data-color-vision="colorblind"], [data-contrast="high"])')

  const ramp = Array.from({ length: 6 }, (_, i) => rgb(scales.get(`heatmap-stop-${i}`) ?? ""))
  const direction = scheme === "dark" ? 1 : -1
  if (ramp.some((color) => !color) || ramp.some((color, i) =>
    i > 0 && direction * (luminance(color) - luminance(ramp[i - 1])) <= 0
  )) {
    failures.push(`${name} accessible heatmap must increase contrast with density`)
  }

  for (const [mode, palette] of [
    ["high", high],
    ["colorblind", colorblind],
    ["combined", new Map([...high, ...colorblind])],
  ]) {
    const colors = new Map([...base, ...palette, ...scales])
    const check = (foreground, background, minimum) => {
      const a = rgb(colors.get(foreground) ?? "")
      const b = rgb(colors.get(background) ?? "")
      if (!a || !b || contrast(a, b) < minimum) {
        failures.push(`${name}/${mode} ${foreground} on ${background} must reach ${minimum}:1`)
      }
    }
    for (const team of ["viz-home-fallback", "viz-away-fallback"]) {
      check(team, "event-marker-foreground", 4.5)
      check(team, "tactical-grass-light", 3)
      check(team, "tactical-grass-dark", 3)
    }
    for (const surface of ["surface-page", "surface-panel"]) {
      for (const token of ["viz-home-fallback", "viz-away-fallback", "status-positive",
        "status-negative", "status-warning", "status-info", "event-important"]) {
        check(token, surface, 4.5)
      }
    }
    if (mode !== "high") continue
    check("action-primary-high-contrast", "text-inverse", 7)
    for (const surface of ["surface-page", "surface-panel", "surface-popover",
      "surface-panel-muted", "surface-input", "action-selected"]) {
      for (const text of ["text-primary", "text-secondary", "text-muted", "action-primary-high-contrast"]) {
        check(text, surface, 7)
      }
      check("border-default", surface, 3)
      check("border-strong", surface, 3)
    }
    check("pitch-line", "tactical-grass-light", 3)
    check("pitch-line", "tactical-grass-dark", 3)
  }
}

for (const [name, path, selector] of presets) {
  const css = read(path)
  const values = declarations(selectorBlock(css, selector))
  const preview = declarations(selectorBlock(css, selector.replace(":root", "[data-theme-preview]")))
  checkAccessibility(name, selector.includes('[data-scheme="dark"]') ? "dark" : "light", values)
  if (name.startsWith("jonukas-")) {
    const shared = declarations(selectorBlock(css, ':root[data-preset="jonukas-paper"][data-contrast="normal"]'))
    for (const token of ["paper-grain", "paper-desktop", "paper-edge-finish", "paper-marker-image"]) {
      if (!values.has(token) && !shared.has(token)) failures.push(`${name} is missing --${token}`)
    }
    for (const [foreground, background] of [
      ["text-primary", "surface-panel"], ["text-muted", "surface-panel"],
      ["text-muted", "surface-page"], ["action-on-primary", "action-primary"],
      ["action-on-primary", "action-primary-hover"], ["action-selected-text", "action-selected"],
      ["status-positive", "surface-panel"], ["status-negative", "surface-panel"],
      ["status-info", "surface-panel"], ["status-warning", "surface-panel"],
    ]) {
      const left = rgb(values.get(foreground) ?? "")
      const right = rgb(values.get(background) ?? "")
      if (!left || !right || contrast(left, right) < 4.5) {
        failures.push(`${name} ${foreground}/${background} contrast is below 4.5:1`)
      }
    }
  }
  for (const token of required) {
    if (!values.has(token)) failures.push(`${name} is missing --${token}`)
  }
  for (const token of ["surface-panel", "action-primary", "status-positive", "status-negative"]) {
    if (!preview.has(token) || preview.get(token) !== values.get(token)) {
      failures.push(`${name} preview must share --${token} with its root theme`)
    }
  }
  for (const token of ["formation-pitch-surface", "heatmap-pitch-surface"]) {
    if (values.get(token)?.toLowerCase() !== "transparent") {
      failures.push(`${name} --${token} must remain transparent`)
    }
  }
  for (const [foreground, background, minimum] of [
    ["text-primary", "surface-page", 4.5],
    ["pitch-line", "tactical-grass-light", 3],
    ["pitch-line", "tactical-grass-dark", 3],
    ["viz-home-fallback", "surface-page", 3],
    ["viz-away-fallback", "surface-page", 3],
  ]) {
    // Inspired presets intentionally retain their own fixed brand/team colors.
    if (!name.startsWith("fm/") && !name.startsWith("jonukas-") && foreground.startsWith("viz-")) continue
    const foregroundToken = foreground === "pitch-line" && values.has("tactical-textured-pitch-line")
      ? "tactical-textured-pitch-line"
      : foreground
    const left = rgb(values.get(foregroundToken) ?? "")
    const right = rgb(values.get(`${background}-normal`) ?? values.get(background) ?? "")
    if (left && right && contrast(left, right) < minimum) {
      failures.push(`${name} ${foreground}/${background} contrast is below ${minimum}:1`)
    }
  }
}

function files(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    return entry.isDirectory() ? files(path) : [path]
  })
}

for (const path of files(sourceRoot)) {
  const normalized = relative(sourceRoot, path).replaceAll("\\", "/")
  const contents = readFileSync(path, "utf8")
  if (normalized !== "styles/themes/fm.css" && /var\(--fm-/.test(contents)) {
    failures.push(`${normalized} references an FM-private token`)
  }
  if ([".ts", ".tsx"].includes(extname(path)) && !normalized.startsWith("theme/presets/")) {
    // Brand defaults, kit-number fallbacks, and ball panel colors stay fixed.
    const stripped = contents
      .replace(normalized === "components/fmmatchlens-logo/FMMatchLensLogo.tsx" ? /"#7c3aed"/g : /$^/g, '""')
      .replace(normalized === "lib/kitRendering.ts" ? /"#(?:ffffff|111111)"/g : /$^/g, '""')
      .replace(normalized === "components/tactical/shared/core/ballMotion.ts" ? /"#(?:0b0f17|ffffff)"/g : /$^/g, '""')
      .replaceAll('"rgba(0, 0, 0, 0)"', '""')
      .replaceAll('"rgb(0, 0, 0)"', '""')
      .replace(/stroke='#[a-f0-9]+'/gi, "")
    if (/#[0-9a-f]{3,8}\b|\bvec3\s*\(\s*\d/gi.test(stripped)) {
      failures.push(`${normalized} contains a hard-coded color`)
    }
  }
  if (/\b(?:bg|text|border|fill|stroke)-(?:white|black)(?:\/\d+)?\b/.test(contents)) {
    failures.push(`${normalized} contains an unthemed black/white utility`)
  }
  for (const match of contents.matchAll(/data-preset=["']([^"']+)["']/g)) {
    if (!knownPresetIds.has(match[1])) failures.push(`${normalized} uses unknown preset ${match[1]}`)
  }
}

if (failures.length > 0) {
  console.error(failures.map((failure) => `- ${failure}`).join("\n"))
  process.exitCode = 1
} else {
  console.log(`Theme contract passed for ${presets.length} preset/scheme definitions in all four accessibility combinations.`)
}
