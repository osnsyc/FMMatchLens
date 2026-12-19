export type TeamColorSource = {
  backgroundColour?: number
  foregroundColour?: number
  outlineColour?: number
  iconForegroundColor?: number
  iconBackgroundColor?: number
  shirtBackgroundColor?: number
  shirtForegroundColor?: number
  shirtOutlineColor?: number
  goalkeeperShirtBackgroundColor?: number
  goalkeeperShirtForegroundColor?: number
  goalkeeperShirtOutlineColor?: number
  shirtStyle?: number
  shirtBackType?: number
  goalkeeperShirtStyle?: number
  goalkeeperShirtBackType?: number
  shirtNumberColor?: number
  shirtNumberOutlineColor?: number
  goalkeeperShirtNumberColor?: number
  goalkeeperShirtNumberOutlineColor?: number
}

export type TeamThemeColors = {
  light: string
  dark: string
}

type ThemeName = keyof TeamThemeColors
type Rgb = { r: number; g: number; b: number }
type Rgba = Rgb & { alpha: number }
type Oklab = { l: number; a: number; b: number }
type Candidate = {
  color: string
  rgb: Rgb
  lab: Oklab
  priority: number
}

type Pair = {
  home: Candidate
  away: Candidate
  deltaE: number
}

type TeamColorConfig = {
  surfaces: Record<ThemeName, Rgb[]>
  fallbacks: { home: string; away: string }
}

const MIN_TEAM_DELTA_E = 0.1
const MIN_GRAPHIC_CONTRAST = 3

let cachedColorConfig: TeamColorConfig | undefined

export type TeamColorAppearance = {
  presetId: string
  resolvedScheme: "light" | "dark"
  colorVision: "standard" | "colorblind"
  contrast?: "normal" | "high"
  teamColorMode?: "source" | "fixed"
}

const displayColorCache = new Map<string, { home: string; away: string }>()

export function selectTeamDisplayColors(
  homeSource: TeamColorSource | undefined,
  awaySource: TeamColorSource | undefined,
  appearance: TeamColorAppearance
): { home: string; away: string } {
  // Club colours can be indistinguishable or unreadable on the pitch. Use
  // the accessible display pair for diagrams and leave the kit data intact.
  if (
    appearance.teamColorMode === "fixed" ||
    appearance.colorVision === "colorblind" ||
    appearance.contrast === "high"
  ) {
    const style = getComputedStyle(document.documentElement)
    const key = `fixed:${style.getPropertyValue("--viz-home-fallback")}:${style.getPropertyValue("--viz-away-fallback")}`
    const cached = displayColorCache.get(key)
    if (cached) return cached
    const colors = readCurrentColorConfig().fallbacks
    displayColorCache.set(key, colors)
    return colors
  }

  const sourceKey = [homeSource, awaySource]
    .flatMap((source) => [source?.shirtBackgroundColor ?? source?.iconBackgroundColor, source?.backgroundColour, source?.foregroundColour, source?.outlineColour])
    .join(":")
  const cacheKey = `${teamColorCacheKey(appearance)}:${sourceKey}`
  const cached = displayColorCache.get(cacheKey)
  if (cached) return cached

  const config = readCurrentColorConfig()
  const homeCandidates = candidatesFrom(homeSource, config.fallbacks.home)
  const awayCandidates = candidatesFrom(awaySource, config.fallbacks.away)
  const pairs = homeCandidates.flatMap((home) => awayCandidates.map((away) => ({
    home,
    away,
    deltaE: oklabDeltaE(home.lab, away.lab),
  })))
  const distinct = pairs.filter((pair) => pair.deltaE >= MIN_TEAM_DELTA_E)
  const selected = selectPairForTheme(
    distinct.length > 0 ? distinct : keepMostDistinctPairs(pairs),
    config.surfaces[appearance.resolvedScheme]
  )
  const result = { home: selected.home.color, away: selected.away.color }
  displayColorCache.set(cacheKey, result)
  return result
}

export function teamColorCacheKey(appearance: TeamColorAppearance) {
  return `${appearance.presetId}:${appearance.resolvedScheme}:${appearance.colorVision}:${appearance.contrast ?? "normal"}`
}

function readCurrentColorConfig(): TeamColorConfig {
  const canvas = document.createElement("canvas")
  canvas.width = 1
  canvas.height = 1
  const context = canvas.getContext("2d", { willReadFrequently: true })
  if (!context) throw new Error("Unable to read theme colors")
  const style = getComputedStyle(document.documentElement)
  const page = readCssColor(context, style.getPropertyValue("--surface-page"))
  const panel = compositeColor(
    readCssColor(context, style.getPropertyValue("--surface-panel")),
    page
  )
  return {
    surfaces: { light: [page, panel], dark: [page, panel] },
    fallbacks: {
      home: rgbToHex(readCssColor(context, style.getPropertyValue("--viz-home-fallback"))),
      away: rgbToHex(readCssColor(context, style.getPropertyValue("--viz-away-fallback"))),
    },
  }
}

export function selectTeamThemeColors(
  homeSource?: TeamColorSource,
  awaySource?: TeamColorSource
): { home: TeamThemeColors; away: TeamThemeColors } {
  const colorConfig = getTeamColorConfig()
  const homeCandidates = candidatesFrom(
    homeSource,
    colorConfig.fallbacks.home
  )
  const awayCandidates = candidatesFrom(
    awaySource,
    colorConfig.fallbacks.away
  )
  const allPairs = homeCandidates.flatMap((home) =>
    awayCandidates.map((away) => ({
      home,
      away,
      deltaE: oklabDeltaE(home.lab, away.lab),
    }))
  )

  // ΔE is an initial gate. If the source data contains no sufficiently distinct
  // combination, keep the best-separated combinations instead of inventing a
  // color that is not present in the metadata.
  const distinctPairs = allPairs.filter(
    (pair) => pair.deltaE >= MIN_TEAM_DELTA_E
  )
  const candidatePairs =
    distinctPairs.length > 0
      ? distinctPairs
      : keepMostDistinctPairs(allPairs)

  const light = selectPairForTheme(
    candidatePairs,
    colorConfig.surfaces.light
  )
  const dark = selectPairForTheme(
    candidatePairs,
    colorConfig.surfaces.dark
  )

  return {
    home: { light: light.home.color, dark: dark.home.color },
    away: { light: light.away.color, dark: dark.away.color },
  }
}

function candidatesFrom(
  source: TeamColorSource | undefined,
  fallback: string
): Candidate[] {
  const colors = [
    source?.shirtBackgroundColor ?? source?.iconBackgroundColor,
    source?.backgroundColour,
    source?.foregroundColour,
    source?.outlineColour,
  ]
    .map(argbToHex)
    .filter((color): color is string => color !== undefined)

  // A Set deliberately removes exact RGB duplicates only. Similar colors remain
  // valid candidates and are handled by ΔE when the two teams are compared.
  const uniqueColors = [...new Set(colors)]
  if (uniqueColors.length === 0) uniqueColors.push(fallback)

  return uniqueColors.map((color, priority) => {
    const rgb = hexToRgb(color)
    return { color, rgb, lab: rgbToOklab(rgb), priority }
  })
}

function selectPairForTheme(pairs: Pair[], surfaces: Rgb[]): Pair {
  const scored = pairs.map((pair) => {
    const homeContrast = minimumSurfaceContrast(pair.home.rgb, surfaces)
    const awayContrast = minimumSurfaceContrast(pair.away.rgb, surfaces)

    return {
      pair,
      homeContrast,
      awayContrast,
      minimumContrast: Math.min(homeContrast, awayContrast),
      totalContrast: homeContrast + awayContrast,
      bothReadable:
        homeContrast >= MIN_GRAPHIC_CONTRAST &&
        awayContrast >= MIN_GRAPHIC_CONTRAST,
    }
  })

  scored.sort((left, right) => {
    // When both colors are readable, preserve the home team's source priority:
    // shirt background, then background, foreground, and outline.
    if (left.bothReadable !== right.bothReadable) {
      return Number(right.bothReadable) - Number(left.bothReadable)
    }
    if (left.bothReadable && right.bothReadable) {
      const homePriority = left.pair.home.priority - right.pair.home.priority
      if (homePriority !== 0) return homePriority
    }

    const minimumContrast = right.minimumContrast - left.minimumContrast
    if (Math.abs(minimumContrast) > 1e-9) return minimumContrast

    const totalContrast = right.totalContrast - left.totalContrast
    if (Math.abs(totalContrast) > 1e-9) return totalContrast

    const separation = right.pair.deltaE - left.pair.deltaE
    if (Math.abs(separation) > 1e-9) return separation

    const homePriority = left.pair.home.priority - right.pair.home.priority
    if (homePriority !== 0) return homePriority
    return left.pair.away.priority - right.pair.away.priority
  })

  return scored[0].pair
}

function getTeamColorConfig(): TeamColorConfig {
  if (cachedColorConfig) return cachedColorConfig

  const canvas = document.createElement("canvas")
  canvas.width = 1
  canvas.height = 1
  const context = canvas.getContext("2d", { willReadFrequently: true })
  if (!context) throw new Error("Unable to read theme colors")

  const readTheme = (theme: ThemeName): Rgb[] => {
    const probe = document.createElement("div")
    probe.className = theme
    probe.style.cssText = [
      "position:fixed",
      "visibility:hidden",
      "pointer-events:none",
      "background-color:var(--background)",
      "color:var(--card)",
    ].join(";")
    document.body.appendChild(probe)

    const computedStyle = getComputedStyle(probe)
    const background = readCssColor(
      context,
      computedStyle.backgroundColor
    )
    const card = compositeColor(
      readCssColor(context, computedStyle.color),
      background
    )
    probe.remove()

    return [background, card]
  }

  const rootStyle = getComputedStyle(document.documentElement)
  cachedColorConfig = {
    surfaces: {
      light: readTheme("light"),
      dark: readTheme("dark"),
    },
    fallbacks: {
      home: rgbToHex(
        readCssColor(
          context,
          rootStyle.getPropertyValue("--team-home-fallback")
        )
      ),
      away: rgbToHex(
        readCssColor(
          context,
          rootStyle.getPropertyValue("--team-away-fallback")
        )
      ),
    },
  }
  return cachedColorConfig
}

function readCssColor(
  context: CanvasRenderingContext2D,
  color: string
): Rgba {
  context.clearRect(0, 0, 1, 1)
  context.fillStyle = "rgba(0, 0, 0, 0)"
  context.fillStyle = color
  context.fillRect(0, 0, 1, 1)
  const [r, g, b, alpha] = context.getImageData(0, 0, 1, 1).data
  return { r, g, b, alpha: alpha / 255 }
}

function compositeColor(foreground: Rgba, background: Rgb): Rgb {
  return {
    r: foreground.r * foreground.alpha + background.r * (1 - foreground.alpha),
    g: foreground.g * foreground.alpha + background.g * (1 - foreground.alpha),
    b: foreground.b * foreground.alpha + background.b * (1 - foreground.alpha),
  }
}

function keepMostDistinctPairs(pairs: Pair[]): Pair[] {
  const maximum = Math.max(...pairs.map((pair) => pair.deltaE))
  return pairs.filter((pair) => Math.abs(pair.deltaE - maximum) < 1e-9)
}

function minimumSurfaceContrast(color: Rgb, surfaces: Rgb[]): number {
  return Math.min(...surfaces.map((surface) => contrastRatio(color, surface)))
}

function contrastRatio(left: Rgb, right: Rgb): number {
  const leftLuminance = relativeLuminance(left)
  const rightLuminance = relativeLuminance(right)
  const lighter = Math.max(leftLuminance, rightLuminance)
  const darker = Math.min(leftLuminance, rightLuminance)
  return (lighter + 0.05) / (darker + 0.05)
}

function relativeLuminance({ r, g, b }: Rgb): number {
  const linearize = (channel: number) => {
    const value = channel / 255
    return value <= 0.04045
      ? value / 12.92
      : ((value + 0.055) / 1.055) ** 2.4
  }

  return (
    0.2126 * linearize(r) +
    0.7152 * linearize(g) +
    0.0722 * linearize(b)
  )
}

function rgbToOklab({ r, g, b }: Rgb): Oklab {
  const linearize = (channel: number) => {
    const value = channel / 255
    return value <= 0.04045
      ? value / 12.92
      : ((value + 0.055) / 1.055) ** 2.4
  }
  const red = linearize(r)
  const green = linearize(g)
  const blue = linearize(b)
  const l = Math.cbrt(0.4122214708 * red + 0.5363325363 * green + 0.0514459929 * blue)
  const m = Math.cbrt(0.2119034982 * red + 0.6806995451 * green + 0.1073969566 * blue)
  const s = Math.cbrt(0.0883024619 * red + 0.2817188376 * green + 0.6299787005 * blue)

  return {
    l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  }
}

function oklabDeltaE(left: Oklab, right: Oklab): number {
  return Math.hypot(left.l - right.l, left.a - right.a, left.b - right.b)
}

function argbToHex(argb?: number): string | undefined {
  if (argb == null || !Number.isFinite(argb) || argb === 0) return undefined
  const rgb = (argb >>> 0) & 0x00ffffff
  return `#${rgb.toString(16).padStart(6, "0").toUpperCase()}`
}

function hexToRgb(hex: string): Rgb {
  const value = Number.parseInt(hex.slice(1), 16)
  return {
    r: (value >>> 16) & 0xff,
    g: (value >>> 8) & 0xff,
    b: value & 0xff,
  }
}

function rgbToHex({ r, g, b }: Rgb): string {
  const channel = (value: number) =>
    Math.round(value).toString(16).padStart(2, "0")
  return `#${channel(r)}${channel(g)}${channel(b)}`.toUpperCase()
}
