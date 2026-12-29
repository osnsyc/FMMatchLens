import { Container, Graphics, Text } from "pixi.js"
import {
  DEFAULT_IMPACT_CONFIG,
  frameImpact,
  LOOSE_SEC,
  WARNING_SEC,
  PRESSURE_SEC,
  type FrameImpact,
} from "../core/pressureStats"
import type { TacticalMotionFrame } from "../core/types"

type Point = { x: number; y: number }
type Rect = Point & { width: number; height: number }
export type PressurePalette = {
  urgent: number
  close: number
  middle: number
  loose: number
  track: number
  text: number
  fontFamily: string[]
}
const full = Math.PI * 2
const top = -Math.PI / 2

export function countdownScale(seconds: number) {
  const horizon = DEFAULT_IMPACT_CONFIG.horizonSec
  const band =
    seconds < PRESSURE_SEC
      ? "urgent"
      : seconds < WARNING_SEC
        ? "close"
        : seconds < LOOSE_SEC
          ? "middle"
          : "loose"
  return {
    label: seconds > 0 && seconds < 0.1 ? "<0.1 s" : `${seconds.toFixed(1)} s`,
    fraction: Math.min(1, seconds / horizon),
    band,
  } as const
}

// Pixi connects an arc to the previous pen position (initially the pitch origin).
function arc(g: Graphics, center: Point, radius: number, start: number, end: number) {
  const { x, y } = center
  return g
    .moveTo(x + radius * Math.cos(start), y + radius * Math.sin(start))
    .arc(x, y, radius, start, end)
}

function overlaps(a: Rect, b: Rect) {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  )
}

export function countdownPlacement(
  center: Point,
  ring: number,
  label: Pick<Rect, "width" | "height">,
  width: number,
  height: number,
  obstacles: readonly Rect[]
) {
  const gap = ring + 3
  const midX = center.x - label.width / 2,
    midY = center.y - label.height / 2
  return [
    { x: midX, y: center.y + gap, ...label },
    { x: center.x + gap, y: midY, ...label },
    { x: center.x - gap - label.width, y: midY, ...label },
  ].find(
    (box) =>
      box.x >= 4 &&
      box.y >= 4 &&
      box.x + box.width <= width - 4 &&
      box.y + box.height <= height - 4 &&
      !obstacles.some((o) => overlaps(box, o))
  )
}

/** Geometry lives below the markers. The label layer is independently placed above them. */
export class PressureCountdownRenderer {
  readonly geometry = new Graphics()
  readonly labels = new Container()
  private readonly label = new Text({
    text: "",
    style: {
      fontSize: 11,
      fontWeight: "bold",
      align: "center",
      lineHeight: 14,
    },
  })
  private sample?: TacticalMotionFrame
  private impact?: FrameImpact | null
  private center?: Point
  private selected = false
  private palette: PressurePalette

  constructor(palette: PressurePalette) {
    this.palette = palette
    this.label.anchor.set(0.5)
    this.labels.addChild(this.label)
    this.updateAppearance(palette)
    this.clear()
  }
  updateAppearance(palette: PressurePalette) {
    this.palette = palette
    this.label.style.fontFamily = palette.fontFamily
    this.label.style.fill = palette.text
  }
  clear() {
    this.sample = undefined
    this.impact = undefined
    this.center = undefined
    this.selected = false
    this.geometry.clear()
    this.labels.visible = false
  }
  select(x: number, y: number) {
    if (!this.center) return false
    const hit = Math.hypot(x - this.center.x, y - this.center.y) <= 18
    const changed = hit || this.selected
    this.selected = hit && !this.selected
    return changed
  }
  render(
    frame: TacticalMotionFrame,
    width: number,
    height: number,
    radius: number,
    paused: boolean,
    names: readonly Rect[]
  ) {
    const sample = frame.sample ?? frame
    if (sample !== this.sample) {
      const previous = this.impact
      this.sample = sample
      this.impact = frameImpact(sample)
      const current = this.impact
      if (
        !current ||
        !previous ||
        current.holderId !== previous.holderId ||
        current.matchId !== previous.matchId ||
        current.period !== previous.period ||
        current.tick < previous.tick ||
        current.tick - previous.tick > 4
      )
        this.selected = false
    }
    const impact = this.impact
    const g = this.geometry.clear()
    this.labels.visible = false
    this.center = undefined
    if (!impact || impact.partial || impact.impactSec == null) {
      this.selected = false
      return
    }
    const seconds = impact.impactSec
    const pitch = sample.pitchDimensions
    if (!pitch || pitch.length <= 0 || pitch.width <= 0) return
    const holder = frame.players.find((p) => p.playerId === impact.holderId)
    if (!holder) return
    const defender = frame.players.find((p) => p.playerId === impact.defenderId)
    const pixels = (p: Point) => ({
      x: (p.x * width) / 100,
      y: (p.y * height) / 100,
    })
    const center = pixels(holder)
    this.center = center
    const { x, y } = center,
      ring = radius + 4
    const scale = countdownScale(seconds)
    const colors = this.palette,
      color = colors[scale.band]
    g.circle(x, y, ring).stroke({
      width: 3,
      color: colors.track,
      alpha: 0.86,
    })
    if (seconds === 0) {
      for (const r of [ring - 1.5, ring + 1.5])
        g.circle(x, y, r).stroke({ width: 1.7, color })
    } else {
      arc(g, center, ring, top, top + full * scale.fraction).stroke({
        width: 2.5,
        color,
        cap: "round",
      })
    }

    const detail = (paused || this.selected) && defender
    const obstacles = [...names]
    const block = (p: Point, r: number) => {
      const pos = pixels(p)
      obstacles.push({
        x: pos.x - r,
        y: pos.y - r,
        width: 2 * r,
        height: 2 * r,
      })
    }
    for (const p of frame.players) block(p, radius + 4)
    if (frame.ball) block(frame.ball, radius + 2)
    const place = (text: string) => {
      if (this.label.text !== text) this.label.text = text
      return countdownPlacement(
        center,
        ring,
        {
          width: Math.ceil(this.label.width) + 8,
          height: Math.ceil(this.label.height) + 4,
        },
        width,
        height,
        obstacles
      )
    }
    const box =
      (detail &&
        place(
          `${scale.label}\n#${detail.shirtNumber ?? "—"}  <${WARNING_SEC}s ×${impact.nearCount}`
        )) ||
      place(scale.label)
    if (!box) return
    this.labels.visible = true
    this.label.position.set(box.x + box.width / 2, box.y + box.height / 2)
    if (!defender) return
    const end = pixels(defender)
    const dx = end.x - x,
      dy = end.y - y,
      d = Math.hypot(dx, dy)
    const direction = Math.atan2(dy, dx)
    if (d <= ring + radius + 4) {
      arc(g, end, radius + 2, direction - 0.8, direction + 0.8).stroke({
        color,
        width: 2,
        cap: "round",
      })
    } else {
      g.moveTo(x + (dx * (ring + 2)) / d, y + (dy * (ring + 2)) / d)
        .lineTo(
          end.x - (dx * (radius + 2)) / d,
          end.y - (dy * (radius + 2)) / d
        )
        .stroke({ width: 1.5, color, alpha: 0.65 })
    }
    if (!detail || !impact.prediction) return
    const points = [impact.prediction.holder, impact.prediction.defender].map(
      (p) => ({
        x: (p.x * width) / pitch.length,
        y: (p.y * height) / pitch.width,
      })
    )
    if (
      points.some(
        (p) =>
          p.x < 0 ||
          p.x > width ||
          p.y < 0 ||
          p.y > height ||
          overlaps(box, { x: p.x - 3, y: p.y - 3, width: 6, height: 6 })
      )
    )
      return
    for (const p of points) {
      g.circle(p.x, p.y, 2.5).stroke({ color: colors.track, width: 3 })
      g.circle(p.x, p.y, 2.5).stroke({ color, width: 1.5 })
    }
  }
  destroy() {
    this.clear()
    this.geometry.destroy()
    this.labels.destroy({ children: true })
  }
}
