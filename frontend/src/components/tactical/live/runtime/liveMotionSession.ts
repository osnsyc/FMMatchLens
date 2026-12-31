import {
  BallMotion,
  DEFAULT_BALL_RENDER_CONFIG,
  type BallRenderConfig,
  type BallRotation,
} from "../../shared/core/ballMotion"
import type { MotionSample, LiveMotionStatus } from "@/api/liveMotionSource"
import { continuity } from "@/components/tactical/live/core/continuity"
import {
  projectPositionToTacticalBoard,
  needsMotionDisplayRotation,
  projectPositionToPitchMeters,
  validPitchHalf,
} from "@/components/tactical/shared/core/frameProjector"
import { interpolateMotionFrame } from "@/components/tactical/shared/core/interpolation"
import type { TacticalMotionFrame } from "@/components/tactical/shared/core/types"
import {
  measuredVelocity,
  motionVelocity,
} from "@/components/tactical/shared/core/motionVelocity"
import { LiveMotionBuffer } from "./liveMotionBuffer"
import { LIVE_MOTION_DELAY_MS, sampleLiveClock } from "./liveMotionClock"
import { continuousRate, LiveMotionRate } from "./liveMotionRate"
export type MotionPlayerDetails = {
  shirtNumber?: number
  shirtName?: string
  isGoalkeeper?: boolean
}
export class LiveMotionSession {
  private readonly ballMotion: BallMotion
  private buffer = new LiveMotionBuffer()
  private projections = new Map<MotionSample, TacticalMotionFrame>()
  private playerDetails?: ReadonlyMap<number, MotionPlayerDetails>
  private readonly rate = new LiveMotionRate()
  private pending?: { previous: MotionSample; sample: MotionSample }
  lastResetReason?: string
  jumpCount = 0
  get observedMultiplier() {
    return this.rate.multiplier
  }
  get bufferCount() {
    return this.buffer.samples.length + (this.pending ? 1 : 0)
  }
  constructor(config: BallRenderConfig = DEFAULT_BALL_RENDER_CONFIG) {
    this.ballMotion = new BallMotion(config)
  }
  setBallConfig(config: BallRenderConfig) {
    this.ballMotion.setConfig(config)
  }
  reset() {
    this.resetWindow()
    this.pending = undefined
    this.rate.clear()
  }
  private resetWindow() {
    this.buffer.clear()
    this.ballMotion.reset()
    this.projections.clear()
    this.playerDetails = undefined
  }
  suspend() {
    this.reset()
  }
  dispose() {
    this.reset()
  }
  push(sample: MotionSample) {
    if (
      !validPitchHalf(sample.halfPitchWidth) ||
      !validPitchHalf(sample.halfPitchLength)
    )
      return false
    const previous = this.pending?.sample ?? this.buffer.samples.at(-1)
    if (previous) {
      const decision = continuity(previous, sample)
      if (decision.action === "hold") {
        // The source preserves the original clock anchor on a same-tick revision.
        if (
          sample.tick !== previous.tick ||
          sample.sequence < previous.sequence ||
          sample.receivedAtMs !== previous.receivedAtMs ||
          sample === previous
        )
          return false
        this.projections.delete(previous)
        if (this.pending) this.pending.sample = sample
        else this.buffer.samples[this.buffer.samples.length - 1] = sample
        return true
      }
      if (decision.action === "reset") {
        this.lastResetReason = decision.reason
        if (
          decision.reason === "clock-jump" ||
          decision.reason === "relocation"
        ) {
          if (decision.reason === "clock-jump") this.jumpCount++
          this.pending = undefined
          this.resetWindow()
        } else this.reset()
      }
    }
    if (this.pending) {
      const pending = this.pending
      this.pending = undefined
      const candidateRate = continuousRate(pending.previous, pending.sample)!
      const followingRate = continuousRate(pending.sample, sample)
      if (followingRate != null && followingRate >= candidateRate * 0.5) {
        // Sustained acceleration: retain both genuine anchors and learn the new rate.
        this.rate.clear()
        this.rate.record(candidateRate)
        this.rate.record(followingRate)
      } else {
        // One isolated large interval is a clock discontinuity, not a fast run.
        this.lastResetReason = "isolated-clock-jump"
        this.jumpCount++
        this.resetWindow()
        this.rate.record(followingRate)
      }
      this.append(pending.sample)
      this.append(sample)
      return true
    }
    const last = this.buffer.samples.at(-1)
    if (last && this.rate.isCandidate(last, sample)) {
      // Keep the suspect anchor out of the clock until the next WS interval arrives.
      // Reserve one slot for it within the total 32-sample budget.
      if (this.buffer.samples.length >= 32) {
        const evicted = this.buffer.samples.shift()
        if (evicted) this.projections.delete(evicted)
      }
      this.pending = { previous: last, sample }
      return true
    }
    if (last) this.rate.record(continuousRate(last, sample))
    this.append(sample)
    return true
  }
  private append(sample: MotionSample) {
    this.buffer.append(sample)
    const retained = new Set(this.buffer.samples)
    for (const key of this.projections.keys())
      if (!retained.has(key)) this.projections.delete(key)
  }
  sample(
    now: number,
    details: ReadonlyMap<number, MotionPlayerDetails>,
    reduced = false
  ): {
    status: LiveMotionStatus
    frame?: TacticalMotionFrame
    ballRotation?: BallRotation
    animate: boolean
  } {
    if (
      this.pending &&
      now - this.pending.sample.receivedAtMs >= LIVE_MOTION_DELAY_MS
    ) {
      // No confirming successor: snap to the actual observation, never invent a rate.
      const latest = this.pending.sample
      this.pending = undefined
      this.lastResetReason = "unconfirmed-clock-jump"
      this.jumpCount++
      this.resetWindow()
      this.append(latest)
    }
    const sampled = sampleLiveClock(this.buffer.samples, now)
    const newest = this.buffer.samples.at(-1)
    if (newest && now - newest.receivedAtMs > 1500) {
      this.reset()
      return { status: "waiting", animate: false }
    }
    const current = reduced
      ? (this.pending?.sample ?? this.buffer.samples.at(-1))
      : sampled.current
    if (!current) return { status: "buffering", animate: false }
    const project = (s: MotionSample) => {
      let frame = this.projections.get(s)
      if (!frame) {
        const rotate = needsMotionDisplayRotation(s.period, s)
        const position = (x: number, y: number) =>
          projectPositionToTacticalBoard(
            x,
            y,
            rotate,
            s.halfPitchWidth,
            s.halfPitchLength
          )
        const previous = this.buffer.samples[this.buffer.samples.indexOf(s) - 1]
        frame = {
          observation: {
            matchId: s.matchId,
            period: s.period,
            executedStage: s.executedStage,
            missingPositions: s.missingPositions,
          },
          tick: s.tick,
          ballHolderPlayerId: s.ballHolderPlayerId,
          pitchDimensions: {
            length: s.halfPitchLength * 2,
            width: s.halfPitchWidth * 2,
          },
          players: s.players.map((p) => ({
            playerId: p.playerId,
            team: p.team,
            ...details.get(p.playerId),
            ...position(p.x, p.y),
            positionMeters: projectPositionToPitchMeters(
              p.x,
              p.y,
              rotate,
              s.halfPitchWidth,
              s.halfPitchLength
            ),
            angleDegrees:
              p.angleDegrees == null
                ? undefined
                : (p.angleDegrees + 90 + (rotate ? 180 : 0)) % 360,
            displayOnlyVelocity:
              previous?.missingPositions?.some(
                (other) => other.playerId === p.playerId
              ) && !measuredVelocity(p.speed, p.angleDegrees, rotate),
            velocity: motionVelocity(
              p.speed,
              p.angleDegrees,
              s,
              p,
              previous,
              previous?.players.find((other) => other.playerId === p.playerId),
              rotate
            ),
            velocityXPerTick: 0,
            velocityYPerTick: 0,
          })),
          ball: s.ball
            ? {
                ...position(s.ball.x, s.ball.y),
                positionMeters: projectPositionToPitchMeters(
                  s.ball.x,
                  s.ball.y,
                  rotate,
                  s.halfPitchWidth,
                  s.halfPitchLength
                ),
                zCentimeters: s.ball.z,
              }
            : undefined,
        }
        this.projections.set(s, frame)
      }
      return frame
    }
    if (this.playerDetails !== details) {
      this.projections.clear()
      this.playerDetails = details
    }
    const frame =
      !reduced && sampled.next && current.firstHalfAttackDirection === sampled.next.firstHalfAttackDirection
        ? interpolateMotionFrame(
            project(current),
            project(sampled.next),
            sampled.progress
          )
        : project(current)
    // No empty RAF while waiting for the second anchor. Incoming samples wake it.
    const animate =
      !reduced &&
      (this.pending != null ||
        sampled.status === "playing" ||
        (sampled.status === "buffering" && sampled.anchors.length >= 2))
    if (sampled.status === "waiting") {
      this.buffer.clear()
      this.projections.clear()
      this.buffer.append(current)
    }
    // Use the exact observations used by the clock, excluding HTTP seeds.
    const samples = reduced ? this.buffer.samples : sampled.anchors
    const index = samples.indexOf(current)
    return {
      frame,
      ballRotation:
        frame.ball && index >= 0
          ? this.ballMotion.cursor(
              samples,
              index,
              reduced ? 0 : sampled.progress
            )
          : undefined,
      status: reduced ? "playing" : sampled.status,
      animate,
    }
  }
}
