import { afterEach, describe, expect, it, vi } from "vitest"
import { TacticalPlaybackController } from "@/components/tactical/playback/core/playbackRange"
import { TacticalPlaybackFrameSource } from "@/components/tactical/playback/core/frameProjector"
import type { RealtimeFrame } from "@/api/realtimeMatch"
import { Graphics } from "pixi.js"

const { renderOverlays, markerFills, labelStyles } = vi.hoisted(() => ({
  renderOverlays: vi.fn(),
  markerFills: [] as number[],
  labelStyles: [] as { fill: number; fontFamily?: string[] }[],
}))

vi.mock("pixi.js", () => {
  class Container {
    visible = true
    position = { set() {} }
    scale = { set() {} }
    addChild() {}
    removeChild() {}
    removeChildren() {
      return []
    }
    destroy() {}
  }
  class Graphics {
    options?: unknown
    constructor(options?: unknown) {
      this.options = options
    }
    context: unknown
    visible = true
    clear() {
      return this
    }
    moveTo() {
      return this
    }
    bezierCurveTo() {
      return this
    }
    circle() {
      return this
    }
    stroke() {
      return this
    }
    poly() {
      return this
    }
    fill({ color }: { color: number }) {
      markerFills.push(color)
      return this
    }
    destroy() {}
  }
  class Sprite {
    anchor = { set() {} }
    visible = true
  }
  class BitmapText {
    anchor = { set() {} }
    text: string
    style: { fill: number }
    constructor(options: { text: string; style: { fill: number } }) {
      this.text = options.text
      this.style = options.style
      labelStyles.push(this.style)
    }
  }
  class Text {
    anchor = { set() {} }
    scale = { set() {} }
    position = { set() {} }
    visible = true
    text: string
    style: { fill: number }
    constructor(options: { text: string; style: { fill: number } }) {
      this.text = options.text
      this.style = options.style
    }
  }
  return {
    Container,
    Graphics,
    GraphicsContext: Graphics,
    Sprite,
    BitmapText,
    Text,
  }
})

vi.mock(
  "@/components/tactical/playback/renderer/PlaybackOverlayRenderer",
  () => ({
    PlaybackOverlayRenderer: class {
      container = {}
      render = renderOverlays
      clear() {}
      destroy() {}
    },
  })
)

import type { Texture } from "pixi.js"
import type { MotionRenderer } from "@/components/tactical/shared/renderer/MotionRenderer"
import type { TacticalPlayback } from "@/components/tactical/playback/core/types"
import {
  PlaybackRenderer,
  type PlaybackRendererAppearance,
} from "@/components/tactical/playback/renderer/PlaybackRenderer"

function createRenderer(
  reduceMotion: boolean,
  appearance: Partial<PlaybackRendererAppearance> = {},
  motion?: MotionRenderer
) {
  vi.stubGlobal("window", { matchMedia: () => ({ matches: reduceMotion }) })
  vi.stubGlobal(
    "requestAnimationFrame",
    vi.fn(() => 1)
  )
  vi.stubGlobal("cancelAnimationFrame", vi.fn())
  vi.spyOn(performance, "now").mockReturnValue(0)
  return new PlaybackRenderer(
    100,
    100,
    {} as Texture,
    {
      home: 0,
      away: 0,
      foreground: 0,
      important: 0,
      negative: 0,
      neutral: 0,
      success: 0,
      ...appearance,
    },
    undefined,
    vi.fn(),
    undefined,
    motion
  )
}

const playback: TacticalPlayback = {
  id: "test",
  team: "home",
  range: { startTick: 10, endTick: 12 },
  frames: [10, 11, 12].map((tick) => ({ tick, players: [] })),
  overlays: [],
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  renderOverlays.mockClear()
  markerFills.length = 0
  labelStyles.length = 0
})

describe("shared motion renderer ownership", () => {
  it("leaves an injected renderer available after playback is destroyed", () => {
    const motion = {
      container: {},
      clear: vi.fn(),
      renderFrame: vi.fn(),
      resize: vi.fn(),
      updateAppearance: vi.fn(),
      destroy: vi.fn(),
    }
    const renderer = createRenderer(
      true,
      {},
      motion as unknown as MotionRenderer
    )
    renderer.updatePlayback(playback)
    expect(motion.renderFrame).toHaveBeenCalledWith(playback.frames.at(-1))
    motion.clear.mockClear()
    renderer.resize(200, 200)
    renderer.destroy()
    expect(motion.resize).not.toHaveBeenCalled()
    expect(motion.clear).not.toHaveBeenCalled()
    expect(motion.destroy).not.toHaveBeenCalled()
    motion.renderFrame({ tick: 20, players: [] })
    expect(motion.renderFrame).toHaveBeenLastCalledWith({
      tick: 20,
      players: [],
    })
  })
})

describe("playback goalkeeper colors", () => {
  const players = ([
    { playerId: 1, team: "home", isGoalkeeper: true },
    { playerId: 2, team: "away", isGoalkeeper: true },
    { playerId: 3, team: "home", isGoalkeeper: false },
  ] as const).map((player) => ({
    ...player,
    x: 50,
    y: 50,
    velocityXPerTick: 0,
    velocityYPerTick: 0,
  }))
  const goalkeeperPlayback: TacticalPlayback = {
    ...playback,
    frames: [{ tick: 10, players }],
  }

  it("uses each team's GK kit color for the marker and arrow, retaining outfield colors", () => {
    const renderer = createRenderer(true, {
      home: 0x880000,
      away: 0x000088,
      homeGoalkeeperColor: 0xff00bb00,
      awayGoalkeeperColor: 0xffffff00,
    })
    try {
      renderer.updatePlayback(goalkeeperPlayback)
      expect(markerFills).toEqual([
        0x00bb00, 0x00bb00, 0xffff00, 0xffff00, 0x880000, 0x880000,
      ])
      markerFills.length = 0
      renderer.updateAppearance({
        home: 0x880000,
        away: 0x000088,
        foreground: 0,
        important: 0,
        negative: 0,
        neutral: 0,
        success: 0,
        homeGoalkeeperColor: 0xffbb00bb,
        awayGoalkeeperColor: 0xff000000,
      })
      expect(markerFills).toEqual([0xbb00bb, 0xbb00bb, 0, 0])
    } finally {
      renderer.destroy()
    }
  })

  it.each([undefined, 0, Number.NaN])(
    "falls back to team color for invalid GK color %s",
    (color) => {
      const renderer = createRenderer(true, {
        home: 0x880000,
        away: 0x000088,
        homeGoalkeeperColor: color,
        awayGoalkeeperColor: color,
      })
      try {
        renderer.updatePlayback(goalkeeperPlayback)
        expect(markerFills).toEqual([0x880000, 0x880000, 0x000088, 0x000088])
      } finally {
        renderer.destroy()
      }
    }
  )
})

describe("playback redraw state", () => {
  it("loads navigation frames only on demand and honors pause/speed while buffering", async () => {
    const motion = { container: {}, clear: vi.fn(), renderFrame: vi.fn() }
    const renderer = createRenderer(
      false,
      {},
      motion as unknown as MotionRenderer
    )
    let finish!: (frames: readonly RealtimeFrame[]) => void
    let signal!: AbortSignal
    const load = vi.fn(
      (_from: number, _to: number, requestedSignal: AbortSignal) => {
        signal = requestedSignal
        return new Promise<readonly RealtimeFrame[]>((resolve) => {
          finish = resolve
        })
      }
    )
    const project = vi.fn((raw: readonly RealtimeFrame[]) =>
      raw.map(({ tick }) => ({ tick, players: [] }))
    )
    const source = new TacticalPlaybackFrameSource(
      playback.frames,
      { startTick: 8, endTick: 44 },
      load,
      project
    )
    const controller = new TacticalPlaybackController()
    try {
      renderer.updatePlayback({
        ...playback,
        controller,
        frameSource: source,
        navigationRange: { startTick: 8, endTick: 44 },
      })
      expect(load).not.toHaveBeenCalled()
      controller.seek(20)
      expect(controller.getSnapshot().buffering).toBe(true)
      expect(motion.renderFrame.mock.calls.at(-1)![0].tick).toBe(10)
      expect(load.mock.calls[0].slice(0, 2)).toEqual([19, 44])
      controller.setPlaying(false)
      controller.setSpeed(2)
      finish(
        Array.from({ length: 26 }, (_, index) => ({
          tick: 19 + index,
        })) as RealtimeFrame[]
      )
      await vi.waitFor(() =>
        expect(controller.getSnapshot().buffering).toBe(false)
      )
      expect(controller.getSnapshot()).toMatchObject({
        tick: 20,
        playing: false,
        speed: 2,
      })
      expect(motion.renderFrame.mock.calls.at(-1)![0].tick).toBe(20)
      controller.seek(21)
      expect(load).toHaveBeenCalledTimes(1)
      controller.seek(44)
      expect(controller.getSnapshot().playing).toBe(false)
      controller.setPlaying(true)
      expect(motion.renderFrame.mock.calls.at(-1)![0].tick).toBe(10)
      controller.seek(8)
      expect(load).toHaveBeenCalledTimes(2)
      renderer.updatePlayback(null)
      expect(signal.aborted).toBe(true)
      const calls = motion.renderFrame.mock.calls.length
      finish([{ tick: 8 }] as RealtimeFrame[])
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(motion.renderFrame).toHaveBeenCalledTimes(calls)
      expect(source.cachedFrameCount).toBe(29)
    } finally {
      renderer.destroy()
      source.dispose()
    }
  })
  it("buffers at an unloaded boundary and continues after an 8-second chunk arrives", async () => {
    let now = 0
    const motion = { container: {}, clear: vi.fn(), renderFrame: vi.fn() }
    const renderer = createRenderer(
      false,
      {},
      motion as unknown as MotionRenderer
    )
    vi.spyOn(performance, "now").mockImplementation(() => now)
    const load = vi.fn(
      async (from: number, to: number) =>
        Array.from({ length: to - from + 1 }, (_, i) => ({
          tick: from + i,
        })) as RealtimeFrame[]
    )
    const source = new TacticalPlaybackFrameSource(
      playback.frames,
      { startTick: 8, endTick: 100 },
      load,
      (raw) => raw.map(({ tick }) => ({ tick, players: [] }))
    )
    const controller = new TacticalPlaybackController()
    try {
      renderer.updatePlayback({
        ...playback,
        controller,
        frameSource: source,
        navigationRange: { startTick: 8, endTick: 100 },
      })
      controller.seek(20)
      await vi.waitFor(() =>
        expect(controller.getSnapshot().buffering).toBe(false)
      )
      expect(load.mock.calls[0].slice(0, 2)).toEqual([19, 51])
      now = 8_000
      vi.mocked(requestAnimationFrame).mock.calls.at(-1)![0](now)
      expect(controller.getSnapshot().buffering).toBe(true)
      expect(motion.renderFrame.mock.calls.at(-1)![0].tick).toBe(20)
      await vi.waitFor(() =>
        expect(controller.getSnapshot().buffering).toBe(false)
      )
      expect(load.mock.calls[1].slice(0, 2)).toEqual([52, 83])
      now = 8_250
      vi.mocked(requestAnimationFrame).mock.calls.at(-1)![0](now)
      expect(motion.renderFrame.mock.calls.at(-1)![0].tick).toBe(21)
    } finally {
      renderer.destroy()
      source.dispose()
    }
  })
  it("appends captured trail segments once and updates only the moving tail per frame", () => {
    const motion = { container: {}, clear: vi.fn(), renderFrame: vi.fn() }
    const renderer = createRenderer(
      false,
      {},
      motion as unknown as MotionRenderer
    )
    const curves = vi.spyOn(Graphics.prototype, "bezierCurveTo")
    const destroyed = vi.spyOn(Graphics.prototype, "destroy")
    const frames = Array.from({ length: 81 }, (_, tick) => ({
      tick,
      players: [],
      ball: { x: tick, y: 50, zCentimeters: 0 },
    }))
    const advance = (now: number) =>
      vi.mocked(requestAnimationFrame).mock.calls.at(-1)![0](now)
    try {
      renderer.updatePlayback({
        id: "trail",
        team: "home",
        frames,
        range: { startTick: 0, endTick: 80 },
        overlays: [],
        trail: { target: "ball" },
      })
      advance(250)
      expect(curves).toHaveBeenCalledTimes(2)
      advance(375)
      expect(curves).toHaveBeenCalledTimes(4)
      advance(500)
      expect(curves).toHaveBeenCalledTimes(6)
      advance(7_500)
      const calls = curves.mock.calls.length
      advance(7_525)
      expect(curves).toHaveBeenCalledTimes(calls + 2)
      renderer.resize(200, 200)
      expect(destroyed).toHaveBeenCalled()
      expect(curves.mock.calls.length).toBeGreaterThan(calls + 30 * 2)
      advance(15_000)
      const destroyedBeforeClear = destroyed.mock.calls.length
      renderer.updatePlayback(null)
      expect(
        destroyed.mock.calls.length - destroyedBeforeClear
      ).toBeGreaterThanOrEqual(2)
    } finally {
      renderer.destroy()
    }
  })
  it("pauses without drift, changes speed continuously and seeks neighboring events", () => {
    let now = 0
    const motion = { container: {}, clear: vi.fn(), renderFrame: vi.fn() }
    const renderer = createRenderer(
      false,
      {},
      motion as unknown as MotionRenderer
    )
    vi.spyOn(performance, "now").mockImplementation(() => now)
    const controller = new TacticalPlaybackController()
    const source = new TacticalPlaybackFrameSource(
      Array.from({ length: 8 }, (_, index) => ({
        tick: 8 + index,
        players: [],
      })),
      { startTick: 8, endTick: 15 },
      async () => [],
      () => []
    )
    const listener = vi.fn()
    const unsubscribe = controller.subscribe(listener)
    const currentTick = () => motion.renderFrame.mock.calls.at(-1)![0].tick
    const advance = (time: number) => {
      now = time
      vi.mocked(requestAnimationFrame).mock.calls.at(-1)![0](now)
    }
    try {
      renderer.updatePlayback({
        ...playback,
        controller,
        frameSource: source,
        navigationRange: { startTick: 8, endTick: 15 },
      })
      expect(currentTick()).toBe(10)
      listener.mockClear()
      advance(125)
      expect(currentTick()).toBe(10.5)
      expect(listener).not.toHaveBeenCalled()
      controller.setPlaying(false)
      expect(controller.getSnapshot().playing).toBe(false)
      now = 1125
      controller.setSpeed(2)
      expect(currentTick()).toBe(10.5)
      controller.setPlaying(true)
      advance(1250)
      expect(currentTick()).toBe(11.5)
      controller.setSpeed(0.5)
      expect(currentTick()).toBe(11.5)
      advance(1500)
      expect(currentTick()).toBe(12)
      expect(controller.getSnapshot()).toMatchObject({
        tick: 12,
        playing: false,
        speed: 0.5,
      })
      controller.seek(8)
      expect(currentTick()).toBe(8)
      expect(controller.getSnapshot().playing).toBe(false)
      controller.setPlaying(true)
      advance(1750)
      expect(currentTick()).toBe(8.5)
      controller.seek(100)
      expect(currentTick()).toBe(15)
      expect(controller.getSnapshot().playing).toBe(false)
      controller.setPlaying(true)
      expect(currentTick()).toBe(10)
      renderer.updatePlayback(null)
      const calls = motion.renderFrame.mock.calls.length
      controller.seek(9)
      expect(motion.renderFrame).toHaveBeenCalledTimes(calls)
    } finally {
      unsubscribe()
      renderer.destroy()
      source.dispose()
    }
  })
  it("updates existing player labels and overlays when the theme font changes", () => {
    const renderer = createRenderer(true, { fontFamily: ["Inter Variable"] })
    const frame: TacticalPlayback = {
      ...playback,
      frames: [
        {
          tick: 10,
          players: [
            {
              playerId: 1,
              team: "home",
              x: 50,
              y: 50,
              shirtNumber: 9,
              velocityXPerTick: 0,
              velocityYPerTick: 0,
            },
          ],
        },
      ],
    }
    try {
      renderer.updatePlayback(frame)
      expect(labelStyles).toHaveLength(1)
      expect(labelStyles[0].fontFamily).toEqual(["Inter Variable"])
      renderer.updateAppearance({
        home: 0,
        away: 0,
        foreground: 0,
        important: 0,
        negative: 0,
        neutral: 0,
        success: 0,
        fontFamily: ["IBM Plex Mono"],
      })
      expect(labelStyles).toHaveLength(1)
      expect(labelStyles[0].fontFamily).toEqual(["IBM Plex Mono"])
      expect(renderOverlays.mock.calls.at(-1)?.[4].fontFamily).toEqual([
        "IBM Plex Mono",
      ])
    } finally {
      renderer.destroy()
    }
  })

  it("keeps the final frame after reduced-motion redraws", () => {
    const renderer = createRenderer(true)
    try {
      renderer.updatePlayback(playback)
      renderer.resize(200, 200)
      renderer.updateTextResolver((text) => text.defaultValue)
      expect(renderOverlays.mock.calls.map((call) => call[1].tick)).toEqual([
        12, 12, 12,
      ])
      expect(requestAnimationFrame).not.toHaveBeenCalled()
    } finally {
      renderer.destroy()
    }
  })

  it("stops at the exact last frame and preserves it on redraw", () => {
    const renderer = createRenderer(false)
    try {
      renderer.updatePlayback(playback)
      const advance = vi.mocked(requestAnimationFrame).mock.calls[0][0]
      advance(500)
      renderer.resize(200, 200)
      expect(renderOverlays.mock.calls.map((call) => call[1].tick)).toEqual([
        10, 12, 12,
      ])
      expect(requestAnimationFrame).toHaveBeenCalledTimes(1)
    } finally {
      renderer.destroy()
    }
  })
})
