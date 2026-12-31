import type { MotionSample } from "@/api/liveMotionSource"
import type { RealtimeFrame } from "@/api/realtimeMatch"
import { playingPeriod } from "@/api/matchPeriod"
import {
  needsMotionDisplayRotation,
  projectPositionToTacticalBoard,
  validPitchHalf,
} from "./frameProjector"

// Ball roll/spin simulation shared by live and archive motion playback, together
// with the fixed visual tuning used by the 3D ball renderer on the tactical board.
export type BallRenderConfig = {
  rollPixelsPerRadian: number
  maxGroundRevPerSec: number
  maxAirRevPerSec: number
  airSpinMultiplier: number
  groundCenterCm: number
  groundStartThresholdCm: number
  groundHoldThresholdCm: number
  groundSpeedThreshold: number
  rollSpeedThreshold: number
  maxRotationGapSec: number
  lightAzimuthDeg: number
  lightElevationDeg: number
  diameterGrowthPerMeter: number
  diameterGrowthCapMeters: number
  diffuseAmbient: number
  diffuseStrength: number
  glossExponent: number
  glossStrength: number
  edgeShadeMin: number
  edgeShadeWidth: number
  darkPanelColor: string
  lightPanelColor: string
  shadowOpacity: number
  shadowSize: number
  shadowSoftness: number
  ballSizeRatio: number
}

export const DEFAULT_BALL_RENDER_CONFIG: BallRenderConfig = {
  // Board pixels travelled per radian of ground roll; lower spins faster.
  rollPixelsPerRadian: 7.0,
  // Soft ceilings for ground rolling and airborne backspin (rev/s), passed
  // through limitSpin so fast motion saturates smoothly instead of clipping.
  maxGroundRevPerSec: 12,
  maxAirRevPerSec: 1,
  // Visual multiplier on the vertical-speed-derived airborne backspin.
  airSpinMultiplier: 2.5,
  // FIFA size 5 ball is 22 cm across, so its resting centre is 11 cm up.
  groundCenterCm: 11,
  // Strict ground-contact band tuned for the game's coarse ball height data:
  // 0 cm clearance to start rolling, 1 cm hysteresis to stay grounded.
  groundStartThresholdCm: 0,
  groundHoldThresholdCm: 1.0,
  // Vertical speed gate (m/s) for the ground classification (~3 mm hop).
  groundSpeedThreshold: 0.25,
  // Horizontal speed (m/s) below which grounded contact pure-rolls; faster
  // contacts skid or bounce instead.
  rollSpeedThreshold: 10,
  // Sample gaps longer than this start a new rolling segment.
  maxRotationGapSec: 0.75,
  lightAzimuthDeg: -45,
  lightElevationDeg: 60,
  // Per-metre diameter growth above ground, capped at the listed height.
  diameterGrowthPerMeter: 0.05,
  diameterGrowthCapMeters: 15,
  // Shader shading: ambient + diffuse light, gloss sharpness/strength and
  // how quickly the rim falls off towards the shaded edge.
  diffuseAmbient: 0.53,
  diffuseStrength: 0.53,
  glossExponent: 32,
  glossStrength: 0.18,
  edgeShadeMin: 0.65,
  edgeShadeWidth: 0.48,
  // Shader colours for the dark pentagons and light hexagons.
  darkPanelColor: "#0b0f17",
  lightPanelColor: "#ffffff",
  // Soft contact shadow: opacity, size multiplier and falloff softness.
  shadowOpacity: 0.34,
  shadowSize: 1.5,
  shadowSoftness: 1.5,
  // Tuned visually larger than the strict ball/player ratio (~0.12) so the
  // 3D ball stays readable at the 18 px marker size cap.
  ballSizeRatio: 0.5,
}

export function sameBallRenderConfig(a: BallRenderConfig, b: BallRenderConfig) {
  return (
    Object.keys(DEFAULT_BALL_RENDER_CONFIG) as (keyof BallRenderConfig)[]
  ).every((key) => a[key] === b[key])
}

// Unit vector towards the sun in shader space. Azimuth 0 points +X (east),
// -90 points -Y (south on screen); elevation is measured from the pitch plane.
export function ballLight(
  config: Pick<
    BallRenderConfig,
    "lightAzimuthDeg" | "lightElevationDeg"
  > = DEFAULT_BALL_RENDER_CONFIG
) {
  const elevation = (config.lightElevationDeg * Math.PI) / 180
  const azimuth = (config.lightAzimuthDeg * Math.PI) / 180
  const horizontal = Math.cos(elevation)
  return [
    horizontal * Math.cos(azimuth),
    horizontal * Math.sin(azimuth),
    Math.sin(elevation),
  ] as const
}
export type Quaternion = readonly [number, number, number, number]
export type BallRotation = (width: number, height: number) => Quaternion
export const IDENTITY: Quaternion = [0, 0, 0, 1]
type Sample = MotionSample | RealtimeFrame
type Point = {
  x: number
  y: number
  z: number
  t: number
  // Raw pitch metres, kept for the horizontal pure-rolling speed check.
  mx: number
  my: number
}
type Anchor = { point: Point; grounded: boolean; rotation: Quaternion }
type Segment = {
  current: Sample
  next?: Sample
  from: Anchor
  to?: Omit<Anchor, "rotation">
  start: number
  progress: number
}

export function ballAppearance(
  zCentimeters: number,
  pixelsPerMeter: number,
  baseDiameter: number,
  config: BallRenderConfig = DEFAULT_BALL_RENDER_CONFIG
) {
  const light = ballLight(config)
  const height = Math.max(0, (zCentimeters - config.groundCenterCm) / 100)
  const projection = (height * pixelsPerMeter) / light[2]
  return {
    diameter:
      baseDiameter *
      (1 +
        Math.min(config.diameterGrowthCapMeters, height) *
          config.diameterGrowthPerMeter),
    // Cast opposite the light, switching from shader Y-up to board Y-down.
    shadowX: -projection * light[0],
    shadowY: projection * light[1],
  }
}

function project(
  sample: Sample | undefined,
  width: number,
  height: number,
  config: BallRenderConfig
): Point | undefined {
  if (
    !sample ||
    !validPitchHalf(sample.halfPitchWidth) ||
    !validPitchHalf(sample.halfPitchLength)
  )
    return
  const ball =
    "ballXCentimeters" in sample
      ? {
          x: sample.ballXCentimeters / 100,
          y: sample.ballYCentimeters / 100,
          z: sample.ballZCentimeters,
        }
      : sample.ball
  if (!ball || ![sample.tick, ball.x, ball.y, ball.z].every(Number.isFinite))
    return
  const { x, y } = projectPositionToTacticalBoard(
    ball.x,
    ball.y,
    needsMotionDisplayRotation(playingPeriod(sample), sample),
    sample.halfPitchWidth,
    sample.halfPitchLength
  )
  return {
    x: (x * width) / 100,
    y: (y * height) / 100,
    z: (ball.z - config.groundCenterCm) / 100,
    t: sample.tick * 0.25,
    mx: ball.x,
    my: ball.y,
  }
}

function continuous(a: Sample, b: Sample, config: BallRenderConfig) {
  const ticks = b.tick - a.tick
  return (
    a.matchId === b.matchId &&
    playingPeriod(a) === playingPeriod(b) &&
    a.firstHalfAttackDirection === b.firstHalfAttackDirection &&
    ticks > 0 &&
    ticks * 0.25 <= config.maxRotationGapSec
  )
}

// Classify at observed points only, using the central vertical velocity so a
// bounce through the contact band doesn't immediately switch to rolling.
function grounded(
  previous: Anchor | undefined,
  point: Point,
  next = point,
  config: BallRenderConfig = DEFAULT_BALL_RENDER_CONFIG
) {
  const before = previous?.point ?? point
  const speed = Math.abs(next.z - before.z) / (next.t - before.t || 1)
  const low = point.z <= config.groundStartThresholdCm / 100
  if (previous?.grounded ?? low)
    return (
      point.z <= config.groundHoldThresholdCm / 100 &&
      (low || speed <= config.groundSpeedThreshold)
    )
  return low && speed < config.groundSpeedThreshold
}

// Nearly linear at low speed, with a gradually decreasing slope instead
// of a hard cutoff. Rates are radians per match second.
function limitSpin(rate: number, ceiling: number) {
  return rate / Math.hypot(1, rate / ceiling)
}

function rotate(
  from: Anchor,
  to: Point,
  landed: boolean,
  fraction: number,
  config: BallRenderConfig = DEFAULT_BALL_RENDER_CONFIG
): Quaternion {
  const { point, rotation } = from
  const dt = to.t - point.t
  const dx = to.x - point.x,
    dy = to.y - point.y
  const distance = Math.hypot(dx, dy)
  if (!fraction || !distance) return rotation

  // Use the full sample interval for speed, even when seeking mid-segment.
  // Airborne backspin follows vertical speed, scaled by airSpinMultiplier
  // and capped by maxAirRevPerSec. A grounded ball only pure-rolls below
  // rollSpeedThreshold; faster balls are treated as skidding/bouncing contact.
  const horizontalSpeed = Math.hypot(to.mx - point.mx, to.my - point.my) / dt
  const rolling =
    from.grounded && landed && horizontalSpeed < config.rollSpeedThreshold
  const maxGroundOmega = config.maxGroundRevPerSec * 2 * Math.PI
  const maxAirOmega = config.maxAirRevPerSec * 2 * Math.PI
  const omega = rolling
    ? limitSpin(rateFromDistance(distance, dt, config), maxGroundOmega)
    : -limitSpin(
        (Math.abs(to.z - point.z) / dt) * config.airSpinMultiplier,
        maxAirOmega
      )
  if (omega === 0) return rotation
  const half = (omega * dt * fraction) / 2
  // Screen Y points down, the shader's Y points up.
  const scale = Math.sin(half) / distance
  const a = dy * scale,
    b = dx * scale,
    c = Math.cos(half)
  const [x, y, z, w] = rotation
  const X = c * x + a * w + b * z
  const Y = c * y + b * w - a * z
  const Z = c * z + a * y - b * x
  const W = c * w - a * x - b * y
  const length = Math.hypot(X, Y, Z, W)
  return [X / length, Y / length, Z / length, W / length]
}

function rateFromDistance(
  distance: number,
  dt: number,
  config: BallRenderConfig
) {
  return distance / dt / config.rollPixelsPerRadian
}

/** Keep the segment last drawn and start fresh when the cursor skips it. */
export class BallMotion {
  private segment?: Segment
  private width = 0
  private height = 0
  private config: BallRenderConfig

  constructor(config: BallRenderConfig = DEFAULT_BALL_RENDER_CONFIG) {
    this.config = config
  }

  setConfig(config: BallRenderConfig) {
    if (sameBallRenderConfig(config, this.config)) return
    this.config = config
    this.reset()
  }

  reset() {
    this.segment = undefined
  }

  cursor(
    samples: readonly Sample[],
    index: number,
    progress: number
  ): BallRotation {
    const before = samples[index - 1]
    const current = samples[index]
    const next = samples[index + 1]
    const following = samples[index + 2]
    // Capture the observations, since the live window can move before a redraw.
    return (width, height) => {
      if (width !== this.width || height !== this.height) {
        this.width = width
        this.height = height
        this.reset()
      }
      return this.sample(before, current, next, following, progress)
    }
  }

  private sample(
    before: Sample | undefined,
    current: Sample | undefined,
    next: Sample | undefined,
    following: Sample | undefined,
    progress: number
  ): Quaternion {
    const config = this.config
    if (current && next && !continuous(current, next, config)) next = undefined
    const last = this.segment
    if (
      last &&
      last.current === current &&
      last.next === next &&
      progress >= last.progress
    ) {
      last.progress = progress
      return this.rotationAt(last, progress)
    }
    const point = project(current, this.width, this.height, config)
    if (!current || !point) {
      this.reset()
      return IDENTITY
    }
    const nextPoint = project(next, this.width, this.height, config)
    const followingPoint =
      next && following && continuous(next, following, config)
        ? project(following, this.width, this.height, config)
        : undefined
    const previous = last?.next === current && last.to ? last : undefined
    // A reduced-motion draw can reach each observation before its successor.
    const previousTail =
      last &&
      before === last.current &&
      !last.next &&
      continuous(before, current, config)
        ? last
        : undefined
    const samePoint =
      last?.current === current && progress >= last.progress ? last : undefined
    const contact = grounded(
      (previous ?? previousTail)?.from,
      point,
      nextPoint,
      config
    )
    const from: Anchor = {
      point,
      grounded: contact,
      rotation: previous
        ? this.rotationAt(previous, 1)
        : previousTail
          ? rotate(previousTail.from, point, contact, 1, config)
          : samePoint
            ? this.rotationAt(samePoint, samePoint.progress)
            : IDENTITY,
    }
    this.segment = {
      current,
      next,
      from,
      to: nextPoint && {
        point: nextPoint,
        grounded: grounded(from, nextPoint, followingPoint, config),
      },
      start: previous || previousTail ? 0 : (samePoint?.progress ?? progress),
      progress,
    }
    return this.rotationAt(this.segment, progress)
  }

  private rotationAt({ from, to, start }: Segment, progress: number) {
    return to
      ? rotate(from, to.point, to.grounded, progress - start, this.config)
      : from.rotation
  }
}
