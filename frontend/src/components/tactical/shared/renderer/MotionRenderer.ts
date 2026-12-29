import {
  BitmapText,
  Container,
  Graphics,
  GraphicsContext,
  Sprite,
  Text,
  type Texture,
} from "pixi.js"
import type {
  TacticalMotionBall,
  TacticalMotionFrame,
  TacticalMotionPlayer,
} from "@/components/tactical/shared/core/types"
import {
  DEFAULT_BALL_RENDER_CONFIG,
  sameBallRenderConfig,
  type BallRenderConfig,
  type BallRotation,
} from "../core/ballMotion"
import {
  PressureCountdownRenderer,
  type PressurePalette,
} from "./PressureCountdownRenderer"
import { BallRenderer } from "./BallRenderer"
import type { TeamSide } from "@/types/match"
export type MotionRendererAppearance = {
  pressure?: PressurePalette
  home: number
  away: number
  fontFamily?: string[]
  foreground: number
  colorblind?: boolean
  highContrast?: boolean
  nameColor?: number
  ballShadowColor?: number
  homeGoalkeeperColor?: number
  awayGoalkeeperColor?: number
}
const MOTION_MARKER_RADIUS = 10
const MOTION_MARKER_DIAMETER_HEIGHT_RATIO = 1 / 20
const MOTION_MARKER_MIN_DIAMETER = 14
const MOTION_MARKER_MAX_DIAMETER = 18
const MOTION_NAME_PLAYER_DIAMETER_RATIO = 0.6
const HOLDER_MISSING_GRACE_MS = 350
type MotionMarkerGeometry = {
  key: string
  body: GraphicsContext
  arrow: GraphicsContext
  labelColor: number
  users: number
}
type MotionMarkerRecord = {
  container: Container
  body: Graphics
  arrow: Graphics
  label: BitmapText
  geometry: MotionMarkerGeometry
  team: TeamSide
  shirtNumber?: number
  isGoalkeeper?: boolean
}

export class MotionRenderer {
  readonly container = new Container()
  private pressure?: PressureCountdownRenderer
  private pressureEnabled = false
  private pressureAvailable = false
  private paused = false
  private readonly playerLayer = new Container()
  private readonly ball: Sprite
  private ballRenderer?: BallRenderer
  private ballRenderEnabled = false
  private ballConfig: BallRenderConfig = DEFAULT_BALL_RENDER_CONFIG
  private ballRotation?: BallRotation
  private readonly holderNames: {
    label: Text
    playerId?: number
    lastSeen: number
  }[] = []
  private frameTime = 0
  private readonly markers = new Map<number, MotionMarkerRecord>()
  private readonly geometries = new Map<string, MotionMarkerGeometry>()
  private readonly visiblePlayers = new Set<number>()
  private frame?: TacticalMotionFrame
  private width: number
  private height: number
  private markerScale = 1
  private ballBaseSize = 0
  private appearance: MotionRendererAppearance
  constructor(
    width: number,
    height: number,
    ballTexture: Texture,
    appearance: MotionRendererAppearance
  ) {
    this.width = width
    this.height = height
    this.appearance = appearance
    this.ball = new Sprite(ballTexture)
    this.ball.anchor.set(0.5)
    this.container.addChild(this.playerLayer, this.ball)
    for (let index = 0; index < 2; index++) {
      const label = new Text({
        text: "",
        style: {
          fontFamily: appearance.fontFamily ?? ["sans-serif"],
          fontSize:
            MOTION_MARKER_RADIUS * 2 * MOTION_NAME_PLAYER_DIAMETER_RATIO,
          fill: appearance.nameColor ?? appearance.foreground,
          align: "center",
        },
      })
      label.anchor.set(0.5, 1)
      label.visible = false
      this.holderNames.push({ label, lastSeen: 0 })
      this.container.addChild(label)
    }
    this.updateSizes()
  }
  setPressureEnabled(enabled: boolean) {
    if (enabled === this.pressureEnabled) return
    this.pressureEnabled = enabled
    if (!enabled) this.pressure?.clear()
    else this.drawPressure()
  }

  clearPressure() {
    this.pressureAvailable = false
    this.pressure?.clear()
  }

  selectPressure(x: number, y: number) {
    if (!this.pressure?.select(x, y)) return false
    this.drawPressure()
    return true
  }

  private drawPressure() {
    if (
      !this.frame ||
      !this.pressureEnabled ||
      !this.pressureAvailable ||
      !this.appearance.pressure
    )
      return
    if (!this.pressure) {
      this.pressure = new PressureCountdownRenderer(this.appearance.pressure)
      this.container.addChildAt(this.pressure.geometry, 0)
      this.container.addChild(this.pressure.labels)
    }
    const names = this.holderNames
      .filter(({ label }) => label.visible)
      .map(({ label }) => ({
        x: label.x - label.width / 2,
        y: label.y - label.height,
        width: label.width,
        height: label.height,
      }))
    this.pressure.render(
      this.frame,
      this.width,
      this.height,
      MOTION_MARKER_RADIUS * this.markerScale,
      this.paused,
      names
    )
  }

  setBallRenderEnabled(enabled: boolean) {
    if (enabled === this.ballRenderEnabled) return
    this.ballRenderEnabled = enabled
    if (this.frame?.ball) this.positionBall(this.frame.ball)
  }
  setBallRenderConfig(config: BallRenderConfig) {
    if (sameBallRenderConfig(config, this.ballConfig)) return
    const previousRatio = this.ballConfig.ballSizeRatio
    this.ballConfig = config
    this.ballRenderer?.setConfig(config)
    if (previousRatio !== config.ballSizeRatio) this.updateSizes()
    if (this.frame?.ball) this.positionBall(this.frame.ball)
  }

  renderFrame(
    frame: TacticalMotionFrame,
    now = performance.now(),
    ballRotation?: BallRotation,
    paused = false
  ) {
    this.pressureAvailable = true
    this.paused = paused
    this.ballRotation = ballRotation
    if (this.frame && frame.tick < this.frame.tick) {
      this.clearHolderNames()
    }
    this.frame = frame
    this.frameTime = now
    this.positionFrame(frame, now)
  }

  private positionFrame(frame: TacticalMotionFrame, now: number) {
    const visible = this.visiblePlayers
    visible.clear()
    for (let index = 0; index < Math.min(frame.players.length, 64); index++) {
      const player = frame.players[index]
      visible.add(player.playerId)
      this.positionMarker(player)
    }
    for (const [id, marker] of this.markers) {
      if (!visible.has(id)) {
        this.destroyMarker(marker)
        this.markers.delete(id)
      }
    }
    if (frame.ball) this.positionBall(frame.ball)
    else this.hideBall()
    const holder =
      frame.ballHolderPlayerId != null && visible.has(frame.ballHolderPlayerId)
        ? frame.players.find(
            (player) => player.playerId === frame.ballHolderPlayerId
          )
        : undefined
    if (holder?.shirtName?.trim()) {
      // New holders appear immediately; evict the oldest when both slots are occupied.
      const slot =
        this.holderNames.find((entry) => entry.playerId === holder.playerId) ??
        this.holderNames.find((entry) => entry.playerId == null) ??
        this.holderNames.reduce((oldest, entry) =>
          entry.lastSeen < oldest.lastSeen ? entry : oldest
        )
      slot.playerId = holder.playerId
      slot.lastSeen = now
      if (slot.label.text !== holder.shirtName.trim())
        slot.label.text = holder.shirtName.trim()
    }
    for (const slot of this.holderNames) {
      const displayed = frame.players.find(
        (player) =>
          player.playerId === slot.playerId && visible.has(player.playerId)
      )
      if (!displayed || now - slot.lastSeen >= HOLDER_MISSING_GRACE_MS) {
        slot.playerId = undefined
        slot.label.visible = false
        continue
      }
      slot.label.visible = true
      slot.label.position.set(
        (displayed.x / 100) * this.width,
        (displayed.y / 100) * this.height -
          MOTION_MARKER_RADIUS * this.markerScale -
          6 * this.markerScale
      )
    }
    this.drawPressure()
  }
  resize(width: number, height: number) {
    this.width = width
    this.height = height
    this.updateSizes()
    if (this.frame) this.positionFrame(this.frame, this.frameTime)
  }
  updateAppearance(appearance: MotionRendererAppearance) {
    this.appearance = appearance
    this.ballRenderer?.setShadowColor(appearance.ballShadowColor)
    for (const { label } of this.holderNames) {
      label.style.fontFamily = appearance.fontFamily ?? ["sans-serif"]
      label.style.fill = appearance.nameColor ?? appearance.foreground
    }
    for (const marker of this.markers.values()) this.drawMarker(marker)
    if (appearance.pressure)
      this.pressure?.updateAppearance(appearance.pressure)
    this.drawPressure()
  }
  clear() {
    this.clearPressure()
    this.frame = undefined
    this.clearMarkers()
    this.hideBall()
    this.clearHolderNames()
  }
  private clearHolderNames() {
    for (const slot of this.holderNames) {
      slot.playerId = undefined
      slot.lastSeen = 0
      slot.label.visible = false
      slot.label.text = ""
    }
  }
  destroy() {
    this.clear()
    this.pressure?.destroy()
    this.ballRenderer?.destroy()
    this.container.destroy({ children: true })
  }
  private hideBall() {
    this.ballRotation = undefined
    this.ball.visible = false
    this.ballRenderer?.hide()
  }

  private positionBall(ball: TacticalMotionBall) {
    const x = (ball.x / 100) * this.width
    const y = (ball.y / 100) * this.height
    this.ball.visible = !this.ballRenderEnabled
    if (this.ballRenderEnabled) {
      this.ballRenderer ??= new BallRenderer(
        this.container,
        this.ball,
        this.appearance.ballShadowColor,
        this.ballConfig
      )
      const pitch = this.frame?.pitchDimensions
      this.ballRenderer.draw(
        x,
        y,
        ball.zCentimeters,
        Math.min(
          this.width / (pitch?.length ?? 105),
          this.height / (pitch?.width ?? 68)
        ),
        this.ballBaseSize,
        this.ballRotation?.(this.width, this.height)
      )
      return
    }
    this.ballRenderer?.hide()
    this.ball.position.set(x, y)
    const elevationScale = 1 + clamp(ball.zCentimeters, 0, 300) / 900
    const size = this.ballBaseSize * elevationScale
    this.ball.width = size
    this.ball.height = size
  }

  private positionMarker(player: TacticalMotionPlayer) {
    let marker = this.markers.get(player.playerId)
    if (!marker) {
      const container = new Container()
      container.scale.set(this.markerScale)
      const geometry = this.markerGeometry(player)
      geometry.users++
      const body = new Graphics({ context: geometry.body })
      const arrow = new Graphics({ context: geometry.arrow })
      const label = new BitmapText({
        text: player.shirtNumber == null ? "" : String(player.shirtNumber),
        style: {
          fontFamily: this.appearance.fontFamily ?? ["sans-serif"],
          fontSize: 9,
          fontWeight: "bold",
          fill: this.appearance.foreground,
          align: "center",
        },
      })
      label.anchor.set(0.5)
      // Draw the arrow behind the body so its base cannot cover the inner ring.
      container.addChild(arrow, body, label)
      marker = {
        container,
        body,
        arrow,
        label,
        geometry,
        team: player.team,
        shirtNumber: player.shirtNumber,
        isGoalkeeper: player.isGoalkeeper,
      }
      this.markers.set(player.playerId, marker)
      this.playerLayer.addChild(container)
      this.drawMarker(marker)
    } else if (
      marker.team !== player.team ||
      marker.shirtNumber !== player.shirtNumber ||
      marker.isGoalkeeper !== player.isGoalkeeper
    ) {
      marker.team = player.team
      marker.shirtNumber = player.shirtNumber
      marker.isGoalkeeper = player.isGoalkeeper
      marker.label.text =
        player.shirtNumber == null ? "" : String(player.shirtNumber)
      this.drawMarker(marker)
    }
    marker.container.visible = true
    marker.container.position.set(
      (player.x / 100) * this.width,
      (player.y / 100) * this.height
    )
    marker.arrow.visible = player.angleDegrees != null
    if (player.angleDegrees != null) {
      marker.arrow.rotation = (player.angleDegrees * Math.PI) / 180
    }
  }

  private drawMarker(marker: MotionMarkerRecord) {
    const geometry = this.markerGeometry(marker)
    if (marker.geometry !== geometry) {
      geometry.users++
      marker.body.context = geometry.body
      marker.arrow.context = geometry.arrow
      this.releaseGeometry(marker.geometry)
      marker.geometry = geometry
    }
    marker.label.style.fontFamily = this.appearance.fontFamily ?? ["sans-serif"]
    marker.label.style.fill = geometry.labelColor
    marker.label.style.fontSize = this.appearance.highContrast ? 10 : 9
  }

  private markerGeometry(
    marker: Pick<MotionMarkerRecord, "team" | "isGoalkeeper">
  ) {
    const fallbackColor =
      marker.team === "home" ? this.appearance.home : this.appearance.away
    const goalkeeperColor =
      marker.team === "home"
        ? this.appearance.homeGoalkeeperColor
        : this.appearance.awayGoalkeeperColor
    // A raw keeper kit can undo the accessible team palette. Reverse the
    // number and body colours instead, keeping the team outline and shape.
    const reverse =
      marker.isGoalkeeper &&
      (this.appearance.colorblind || this.appearance.highContrast)
    const square = this.appearance.colorblind && marker.team === "away"
    const teamColor =
      marker.isGoalkeeper &&
      !reverse &&
      goalkeeperColor != null &&
      Number.isFinite(goalkeeperColor) &&
      goalkeeperColor !== 0
        ? (goalkeeperColor >>> 0) & 0x00ffffff
        : fallbackColor
    const labelColor = reverse ? teamColor : this.appearance.foreground
    const fillColor = reverse ? this.appearance.foreground : teamColor
    const width = this.appearance.highContrast ? 2 : 1.5
    const key = `${teamColor}:${labelColor}:${fillColor}:${square}:${width}`
    const cached = this.geometries.get(key)
    if (cached) return cached
    const body = new GraphicsContext()
    const outline = (radius: number) =>
      square
        ? body.roundRect(-radius, -radius, radius * 2, radius * 2, 2)
        : body.circle(0, 0, radius)
    outline(MOTION_MARKER_RADIUS)
      .fill({
        color: fillColor,
        alpha: this.appearance.highContrast ? 1 : 0.96,
      })
      .stroke({ width, color: teamColor })
    outline(MOTION_MARKER_RADIUS - 2).stroke({
      width,
      color: labelColor,
      alpha: this.appearance.highContrast ? 1 : 0.95,
    })
    const arrow = new GraphicsContext()
    arrow
      .poly(
        [
          { x: 0, y: -MOTION_MARKER_RADIUS - 4 },
          { x: -4, y: -MOTION_MARKER_RADIUS + 1 },
          { x: 4, y: -MOTION_MARKER_RADIUS + 1 },
        ],
        true
      )
      .fill({ color: teamColor, alpha: 1 })
    const geometry = { key, body, arrow, labelColor, users: 0 }
    this.geometries.set(key, geometry)
    return geometry
  }

  private updateSizes() {
    // Recompute only at initialization and resize, keeping sizing out of the
    // frame loop. Bound the diameter for both normal and focus views.
    const diameter = clamp(
      this.height * MOTION_MARKER_DIAMETER_HEIGHT_RATIO,
      MOTION_MARKER_MIN_DIAMETER,
      MOTION_MARKER_MAX_DIAMETER
    )
    this.markerScale = diameter / (MOTION_MARKER_RADIUS * 2)
    this.ballBaseSize = diameter * this.ballConfig.ballSizeRatio
    for (const { label } of this.holderNames) {
      label.scale.set(this.markerScale)
    }
    for (const marker of this.markers.values()) {
      marker.container.scale.set(this.markerScale)
    }
  }

  private clearMarkers() {
    for (const marker of this.markers.values()) this.destroyMarker(marker)
    this.markers.clear()
    this.visiblePlayers.clear()
  }

  private destroyMarker(marker: MotionMarkerRecord) {
    marker.container.destroy({ children: true })
    this.releaseGeometry(marker.geometry)
  }

  private releaseGeometry(geometry: MotionMarkerGeometry) {
    if (--geometry.users !== 0) return
    geometry.body.destroy()
    geometry.arrow.destroy()
    this.geometries.delete(geometry.key)
  }
}
function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}
