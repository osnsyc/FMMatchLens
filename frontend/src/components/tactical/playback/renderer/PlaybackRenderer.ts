import {
  MotionRenderer,
  type MotionRendererAppearance,
} from "@/components/tactical/shared/renderer/MotionRenderer"
import type { TacticalRenderScheduler } from "@/components/tactical/shared/runtime/tacticalRenderScheduler"
import {
  PLAYBACK_CHUNK_TICKS,
  type PlaybackCommand,
} from "@/components/tactical/playback/core/playbackRange"
import { Container, Graphics, type Texture } from "pixi.js"

import { interpolateMotionFrame } from "@/components/tactical/shared/core/interpolation"
import type { TacticalMotionFrame } from "@/components/tactical/shared/core/types"
import type {
  TacticalPlayback,
  PlaybackTextResolver,
  PlaybackFrameWindow,
} from "@/components/tactical/playback/core/types"
import {
  PlaybackOverlayRenderer,
  type PlaybackOverlayColors,
} from "@/components/tactical/playback/renderer/PlaybackOverlayRenderer"

export type PlaybackRendererAppearance = PlaybackOverlayColors &
  MotionRendererAppearance

const PLAYBACK_TICK_DURATION_MS = 250

export class PlaybackRenderer {
  readonly container = new Container()
  readonly trailLayer = new Container()
  private readonly motion: MotionRenderer
  private readonly ownsMotion: boolean
  private readonly trail = new Graphics()
  private readonly trailChunks: Graphics[] = []
  private trailSegmentsInChunk = 0
  private trailCommittedIndex = -1
  private trailCommittedTick?: number
  private trailStartTick?: number
  private trailFrameSet?: readonly TacticalMotionFrame[]
  private readonly overlays = new PlaybackOverlayRenderer()
  private width: number
  private height: number
  private appearance: PlaybackRendererAppearance
  private textResolver?: PlaybackTextResolver
  private readonly scheduler?: TacticalRenderScheduler
  private readonly onRender: () => void
  private playback?: TacticalPlayback
  private animationFrame: number | null = null
  private startedAt = 0
  private startedTick = 0
  private cursorTick = 0
  private endTick = 0
  private playing = false
  private speed = 1
  private disconnectControls?: () => void
  private frameIndex = 0
  private trailStartIndex = 0
  private resetTrail = true
  private navigationTrail = false
  private currentProgress = 0
  private loadedWindow?: PlaybackFrameWindow
  private frameRequest?: AbortController
  private buffering = false
  private readonly reduceMotion = window.matchMedia(
    "(prefers-reduced-motion: reduce)"
  ).matches

  constructor(
    width: number,
    height: number,
    ballTexture: Texture,
    appearance: PlaybackRendererAppearance,
    textResolver: PlaybackTextResolver | undefined,
    onRender: () => void,
    scheduler?: TacticalRenderScheduler,
    motion?: MotionRenderer
  ) {
    this.scheduler = scheduler
    this.width = width
    this.height = height
    this.appearance = appearance
    this.textResolver = textResolver
    this.onRender = onRender
    this.trailLayer.addChild(this.trail)
    this.ownsMotion = !motion
    this.motion =
      motion ?? new MotionRenderer(width, height, ballTexture, appearance)
    if (this.ownsMotion)
      this.container.addChild(this.trailLayer, this.motion.container)
    this.container.addChild(this.overlays.container)
    this.container.visible = false
    this.trailLayer.visible = false
  }

  get active() {
    return this.playback != null
  }

  updatePlayback(playback: TacticalPlayback | null) {
    if (samePlayback(this.playback, playback)) return false
    this.cancelAnimation()
    this.abortFrameRequest()
    this.disconnectControls?.()
    this.disconnectControls = undefined
    this.motion.clear()
    this.clearTrail()
    this.overlays.clear()
    this.playback = playback ?? undefined
    this.loadedWindow = playback?.frameSource?.getWindow(
      playback.frames[0].tick
    )
    this.playing = playback != null && !this.reduceMotion
    this.speed = 1
    this.frameIndex = 0
    this.resetTrail = true
    this.navigationTrail = false
    this.currentProgress = 0
    this.container.visible = playback != null
    this.trailLayer.visible = playback != null
    if (!playback) {
      this.onRender()
      return true
    }
    this.startedAt = performance.now()
    this.startedTick = playback.frames[0].tick
    this.endTick = playback.frames.at(-1)!.tick
    this.disconnectControls = playback.controller?.connect(this.handleCommand)
    if (this.reduceMotion) {
      this.drawAtTick(this.endTick)
      return true
    }
    this.drawAtTick(this.startedTick)
    this.scheduleAdvance()
    return true
  }

  updateAppearance(appearance: PlaybackRendererAppearance) {
    this.appearance = appearance
    this.clearTrail(false)
    if (this.ownsMotion) this.motion.updateAppearance(appearance)
    if (this.playback) this.drawFrame(this.frameIndex, this.currentProgress)
  }

  updateTextResolver(textResolver: PlaybackTextResolver) {
    this.textResolver = textResolver
    if (this.playback) this.drawFrame(this.frameIndex, this.currentProgress)
  }

  resize(width: number, height: number) {
    this.width = width
    this.height = height
    this.clearTrail(false)
    if (this.ownsMotion) this.motion.resize(width, height)
    if (this.playback) this.drawFrame(this.frameIndex, this.currentProgress)
  }

  destroy() {
    this.cancelAnimation()
    this.abortFrameRequest()
    this.clearTrail()
    this.disconnectControls?.()
    if (this.ownsMotion) this.motion.clear()
    this.container.removeChild(this.overlays.container)
    this.overlays.destroy()
    if (this.ownsMotion) {
      this.container.removeChild(this.motion.container)
      this.motion.destroy()
    }
    if (!this.ownsMotion) this.trailLayer.destroy({ children: true })
    this.container.destroy({ children: true })
    this.playback = undefined
    this.loadedWindow = undefined
  }

  private readonly advance = (timestamp: number) => {
    this.animationFrame = null
    const playback = this.playback
    if (!playback || !this.playing || this.buffering) return
    const playbackTick = Math.min(
      this.endTick,
      this.startedTick +
        ((timestamp - this.startedAt) * this.speed) / PLAYBACK_TICK_DURATION_MS
    )
    if (
      playback.frameSource &&
      this.loadedWindow &&
      this.loadedWindow.toTick < this.endTick
    ) {
      if (playbackTick >= this.loadedWindow.toTick - 8)
        this.requestFrames(this.loadedWindow.toTick + 1)
      if (playbackTick > this.loadedWindow.toTick) {
        this.buffering = true
        this.startedTick = this.cursorTick
        this.startedAt = timestamp
        playback.controller?.publish(
          this.cursorTick,
          this.playing,
          this.speed,
          true
        )
        return
      }
    }
    if (playbackTick >= this.endTick) this.playing = false
    this.drawAtTick(playbackTick)
    if (this.playing) this.scheduleAdvance()
  }

  private get frames() {
    return this.loadedWindow?.frames ?? this.playback!.frames
  }

  private abortFrameRequest() {
    this.frameRequest?.abort()
    this.frameRequest = undefined
    this.buffering = false
  }

  private requestFrames(tick: number, seek = false) {
    const playback = this.playback
    const source = playback?.frameSource
    if (!source || (!seek && this.frameRequest)) return
    if (seek) this.abortFrameRequest()
    const request = new AbortController()
    this.frameRequest = request
    if (seek) {
      this.buffering = true
      playback.controller?.publish(tick, this.playing, this.speed, true)
    }
    void source
      .ensure(
        tick - 1,
        Math.min(this.endTick, tick + PLAYBACK_CHUNK_TICKS - 1),
        request.signal
      )
      .then((window) => {
        if (
          request.signal.aborted ||
          this.frameRequest !== request ||
          this.playback !== playback
        )
          return
        const cursor = seek ? tick : this.cursorTick
        const merged = seek ? window : source.getWindow(cursor)
        if (!merged?.frames.length)
          throw new Error("No playback frames in requested range")
        const stalled = this.buffering
        this.loadedWindow = merged
        this.frameRequest = undefined
        this.buffering = false
        this.frameIndex = 0
        if (seek || stalled) {
          this.startedTick = cursor
          this.startedAt = performance.now()
        }
        this.drawAtTick(cursor)
        if (this.playing && (seek || stalled)) this.scheduleAdvance()
      })
      .catch((error: unknown) => {
        if (request.signal.aborted || this.frameRequest !== request) return
        this.frameRequest = undefined
        this.buffering = false
        this.playing = false
        this.cancelAnimation()
        playback.controller?.publish(this.cursorTick, false, this.speed)
        if (!(error instanceof Error && error.name === "AbortError"))
          console.error("Unable to load playback frames", error)
      })
  }

  private readonly handleCommand = (command: PlaybackCommand) => {
    if (!this.playback) return
    if (this.buffering && command.type !== "seek") {
      if (command.type === "playing") this.playing = command.playing
      else this.speed = command.speed
      this.playback.controller?.publish(
        this.startedTick,
        this.playing,
        this.speed,
        true
      )
      return
    }
    const now = performance.now()
    const tick = this.playing
      ? Math.min(
          this.endTick,
          this.loadedWindow?.toTick ?? this.endTick,
          this.startedTick +
            ((now - this.startedAt) * this.speed) / PLAYBACK_TICK_DURATION_MS
        )
      : this.cursorTick
    this.cancelAnimation()
    this.startedTick = tick
    if (command.type === "seek") {
      this.abortFrameRequest()
      this.startedTick = clamp(
        command.tick,
        this.playback.navigationRange?.startTick ?? this.frames[0].tick,
        this.playback.navigationRange?.endTick ?? this.frames.at(-1)!.tick
      )
      this.endTick =
        this.startedTick > this.playback.frames.at(-1)!.tick ||
        this.startedTick < this.playback.frames[0].tick
          ? (this.playback.navigationRange?.endTick ?? this.frames.at(-1)!.tick)
          : this.playback.frames.at(-1)!.tick
      this.navigationTrail =
        this.startedTick < this.playback.frames[0].tick ||
        this.startedTick > this.playback.frames.at(-1)!.tick
      this.frameIndex = 0
      this.resetTrail = true
      if (this.playback.frameSource) {
        const cached = this.playback.frameSource.getWindow(this.startedTick)
        if (!cached) {
          this.requestFrames(this.startedTick, true)
          return
        }
        this.loadedWindow = cached
      }
    } else if (command.type === "speed") this.speed = command.speed
    else {
      this.playing = command.playing
      if (this.playing && this.startedTick >= this.endTick) {
        this.startedTick = this.playback.frames[0].tick
        this.endTick = this.playback.frames.at(-1)!.tick
        this.frameIndex = 0
        this.resetTrail = true
        this.navigationTrail = false
        this.loadedWindow = this.playback.frameSource?.getWindow(
          this.startedTick
        )
      }
    }
    this.startedAt = now
    if (this.startedTick >= this.endTick) this.playing = false
    this.drawAtTick(this.startedTick)
    if (this.playing) this.scheduleAdvance()
  }

  private drawAtTick(playbackTick: number) {
    const frames = this.frames
    if (playbackTick >= frames.at(-1)!.tick) {
      this.drawFrame(frames.length - 1, 0)
      return
    }
    while (
      this.frameIndex < frames.length - 2 &&
      frames[this.frameIndex + 1].tick <= playbackTick
    ) {
      this.frameIndex += 1
    }
    const current = frames[this.frameIndex]
    const next = frames[Math.min(frames.length - 1, this.frameIndex + 1)]
    const progress = clamp(
      (playbackTick - current.tick) / Math.max(1, next.tick - current.tick),
      0,
      1
    )
    this.drawFrame(this.frameIndex, progress)
  }

  private drawFrame(frameIndex: number, progress: number) {
    const playback = this.playback
    if (!playback) return
    this.frameIndex = frameIndex
    if (this.resetTrail) {
      this.clearTrail()
      this.trailStartIndex = frameIndex
      this.trailStartTick = this.frames[frameIndex].tick
      this.resetTrail = false
    }
    this.currentProgress = progress
    const frames = this.frames
    const current = frames[Math.min(frameIndex, frames.length - 1)]
    const next = frames[Math.min(frameIndex + 1, frames.length - 1)]
    const renderFrame = interpolateMotionFrame(current, next, progress)
    this.cursorTick = renderFrame.tick
    playback.controller?.publish(
      renderFrame.tick,
      this.playing,
      this.speed,
      this.buffering
    )
    this.motion.renderFrame(renderFrame)
    this.drawTrail(frameIndex, progress, renderFrame)
    this.overlays.render(
      playback,
      renderFrame,
      this.width,
      this.height,
      this.appearance,
      this.textResolver
    )
    this.onRender()
  }

  private clearTrail(resetStart = true) {
    for (const chunk of this.trailChunks) {
      this.trailLayer.removeChild(chunk)
      chunk.destroy()
    }
    this.trailChunks.length = 0
    this.trailSegmentsInChunk = 0
    this.trailCommittedIndex = -1
    this.trailCommittedTick = undefined
    this.trailFrameSet = undefined
    if (resetStart) this.trailStartTick = undefined
    this.trail.clear()
  }

  private trailPoint(index: number) {
    const frame = this.frames[index]
    if (!frame) return undefined
    const trail = this.playback?.trail
    return trail?.target === "player" && !this.navigationTrail
      ? frame.players.find((player) => player.playerId === trail.playerId)
      : frame.ball
  }

  private drawTrail(
    frameIndex: number,
    progress: number,
    rendered: TacticalMotionFrame
  ) {
    const playback = this.playback
    if (!playback?.trail) return
    const trail = playback.trail
    const frames = this.frames
    // Reindex only when a lazy-loaded window changes. Existing geometry survives.
    if (this.trailFrameSet !== frames) {
      this.trailStartIndex = Math.max(
        0,
        frames.findIndex((frame) => frame.tick === this.trailStartTick)
      )
      this.trailCommittedIndex =
        this.trailCommittedTick == null
          ? this.trailStartIndex
          : Math.max(
              this.trailStartIndex,
              frames.findIndex(
                (frame) => frame.tick === this.trailCommittedTick
              )
            )
      this.trailFrameSet = frames
    }
    const color =
      playback.team === "home" ? this.appearance.home : this.appearance.away
    // Commit each captured segment once; cap chunk size to bound re-tessellation.
    while (this.trailCommittedIndex < frameIndex) {
      const index = this.trailCommittedIndex
      const from = this.trailPoint(index)
      const to = this.trailPoint(index + 1)
      if (from && to) {
        if (!this.trailChunks.length || this.trailSegmentsInChunk >= 32) {
          const chunk = new Graphics()
          this.trailChunks.push(chunk)
          this.trailLayer.addChild(chunk)
          this.trailLayer.addChild(this.trail)
          this.trailSegmentsInChunk = 0
        }
        strokeTrailSegment(
          this.trailChunks.at(-1)!,
          from,
          to,
          this.trailPoint(Math.max(this.trailStartIndex, index - 1)) ?? from,
          this.trailPoint(index + 2) ?? to,
          this.width,
          this.height,
          color
        )
        this.trailSegmentsInChunk++
      }
      this.trailCommittedIndex++
      this.trailCommittedTick = frames[this.trailCommittedIndex].tick
    }
    // Only this one interpolated segment changes at animation-frame frequency.
    this.trail.clear()
    const from = this.trailPoint(frameIndex)
    const head =
      trail.target === "player" && !this.navigationTrail
        ? rendered.players.find((player) => player.playerId === trail.playerId)
        : rendered.ball
    if (
      progress > 0 &&
      from &&
      head &&
      (from.x !== head.x || from.y !== head.y)
    ) {
      strokeTrailSegment(
        this.trail,
        from,
        head,
        this.trailPoint(Math.max(this.trailStartIndex, frameIndex - 1)) ?? from,
        this.trailPoint(frameIndex + 2) ?? head,
        this.width,
        this.height,
        color,
        progress
      )
    }
  }
  private scheduleAdvance() {
    if (this.scheduler)
      this.scheduler.setTask("playback", (now) => {
        this.advance(now)
        return this.playback != null && this.playing && !this.buffering
      })
    else this.animationFrame = requestAnimationFrame(this.advance)
  }
  private cancelAnimation() {
    this.scheduler?.removeTask("playback")
    if (this.animationFrame != null) cancelAnimationFrame(this.animationFrame)
    this.animationFrame = null
  }
}

function strokeTrailSegment(
  target: Graphics,
  from: { x: number; y: number },
  to: { x: number; y: number },
  before: { x: number; y: number },
  after: { x: number; y: number },
  width: number,
  height: number,
  color: number,
  progress = 1
) {
  const x = (from.x * width) / 100,
    y = (from.y * height) / 100
  const endX = (to.x * width) / 100,
    endY = (to.y * height) / 100
  const controlX = x + ((to.x - before.x) * progress * width) / 600
  const controlY = y + ((to.y - before.y) * progress * height) / 600
  const endControlX = endX - ((after.x - from.x) * progress * width) / 600
  const endControlY = endY - ((after.y - from.y) * progress * height) / 600
  target
    .moveTo(x, y)
    .bezierCurveTo(controlX, controlY, endControlX, endControlY, endX, endY)
    .stroke({ width: 3, color, alpha: 0.12, cap: "round", join: "round" })
  target
    .moveTo(x, y)
    .bezierCurveTo(controlX, controlY, endControlX, endControlY, endX, endY)
    .stroke({ width: 1.5, color, alpha: 0.68, cap: "round", join: "round" })
}
function samePlayback(
  current: TacticalPlayback | undefined,
  next: TacticalPlayback | null
) {
  if (!current || !next) return current == null && next == null
  if (
    current.controller !== next.controller ||
    current.frameSource !== next.frameSource
  )
    return false
  if (current.id !== next.id || current.frames.length !== next.frames.length)
    return false
  return (
    current.frames[0]?.tick === next.frames[0]?.tick &&
    current.frames.at(-1)?.tick === next.frames.at(-1)?.tick
  )
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}
