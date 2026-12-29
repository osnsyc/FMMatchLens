import { describe, expect, it, vi } from "vitest"
import { BitmapText, Container, Graphics, Sprite, Text, Texture } from "pixi.js"
import { interpolateMotionFrame } from "@/components/tactical/shared/core/interpolation"
import type { PitchTexturePattern } from "@/components/tactical/shared/core/pitchTexture"
import { MotionRenderer } from "@/components/tactical/shared/renderer/MotionRenderer"
import { PitchTextureRenderer } from "@/components/tactical/shared/renderer/PitchTextureRenderer"
import { PixiTacticalRenderer } from "@/components/tactical/PixiTacticalRenderer"
import type { TacticalPlayback } from "@/components/tactical/playback/core/types"
import { DEFAULT_BALL_RENDER_CONFIG } from "@/components/tactical/shared/core/ballMotion"

function motionRenderer() {
  return new MotionRenderer(100, 100, Texture.EMPTY, {
    home: 0xff0000,
    away: 0x0000ff,
    foreground: 0xffffff,
  })
}

function addPlayer(renderer: MotionRenderer, playerId = 1) {
  renderer.renderFrame({
    tick: playerId,
    players: [
      {
        playerId,
        team: "home",
        x: 50,
        y: 50,
        velocityXPerTick: 0,
        velocityYPerTick: 0,
      },
    ],
  })
  const playerLayer = renderer.container.children[0] as Container
  const marker = playerLayer.children[0] as Container
  const contexts = marker.children
    .filter((child): child is Graphics => child instanceof Graphics)
    .map((graphic) => graphic.context)
  expect(contexts).toHaveLength(2)
  return { marker, contexts, playerLayer }
}

describe("motion renderer resource lifecycle with real Pixi objects", () => {
  it("switches team shapes, keeper colours and text on a paused frame", () => {
    const renderer = motionRenderer()
    const normal = {
      home: 0x003e73,
      away: 0x903500,
      awayGoalkeeperColor: 0xff00bb00,
      foreground: 0xffffff,
    }
    const player = { x: 50, y: 50, velocityXPerTick: 0, velocityYPerTick: 0 }
    try {
      renderer.updateAppearance(normal)
      renderer.renderFrame({
        tick: 1,
        players: [
          { ...player, playerId: 1, team: "home", shirtNumber: 8 },
          { ...player, playerId: 2, team: "away", shirtNumber: 9 },
          { ...player, playerId: 3, team: "away", shirtNumber: 1, isGoalkeeper: true },
        ],
      })
      const players = renderer.container.children[0] as Container
      const body = (i: number) => (players.children[i] as Container).children[1] as Graphics
      const label = (i: number) => (players.children[i] as Container).children[2] as BitmapText
      const corner = { x: 8, y: 8 }
      expect(body(1).context.containsPoint(corner)).toBe(false)
      renderer.updateAppearance({ ...normal, colorblind: true })
      expect(body(0).context.containsPoint(corner)).toBe(false)
      expect(body(1).context.containsPoint(corner)).toBe(true)
      expect(body(2).context.containsPoint(corner)).toBe(true)
      expect(label(1).style.fill).toBe(normal.foreground)
      expect(label(2).style.fill).toBe(normal.away)
      renderer.updateAppearance({ ...normal, colorblind: true, highContrast: true })
      expect(label(0).style.fontSize).toBe(10)
      expect(body(1).context.containsPoint(corner)).toBe(true)
      renderer.updateAppearance(normal)
      expect(body(1).context.containsPoint(corner)).toBe(false)
      expect(label(2).style.fill).toBe(normal.foreground)
      expect(label(0).style.fontSize).toBe(9)
    } finally {
      renderer.destroy()
    }
  })

  it("shows new holders immediately, retains two names and evicts the oldest", () => {
    const renderer = motionRenderer()
    const players = [1, 2, 3].map((playerId) => ({
      playerId,
      team: "home" as const,
      shirtName: `PLAYER ${playerId}`,
      x: playerId * 20,
      y: 50,
      velocityXPerTick: 0,
      velocityYPerTick: 0,
    }))
    const labels = renderer.container.children.slice(2) as Text[]
    const names = () =>
      labels
        .filter((label) => label.visible)
        .map((label) => label.text)
        .sort()
    const render = (tick: number, now: number, ballHolderPlayerId?: number) =>
      renderer.renderFrame({ tick, players, ballHolderPlayerId }, now)
    try {
      render(1, 0, 1)
      expect(names()).toEqual(["PLAYER 1"])
      render(2, 50, 2)
      expect(names()).toEqual(["PLAYER 1", "PLAYER 2"])
      render(3, 100, 1)
      expect(names()).toEqual(["PLAYER 1", "PLAYER 2"])
      players[0].x = 35
      render(4, 150)
      expect(labels.find((label) => label.text === "PLAYER 1")?.x).toBe(35)
      render(5, 200, 3)
      expect(names()).toEqual(["PLAYER 1", "PLAYER 3"])
      render(6, 449)
      expect(names()).toEqual(["PLAYER 1", "PLAYER 3"])
      render(7, 450)
      expect(names()).toEqual(["PLAYER 3"])
      render(8, 550)
      expect(names()).toEqual([])
      render(9, 600, 2)
      expect(names()).toEqual(["PLAYER 2"])
      render(1, 650, 1)
      expect(names()).toEqual(["PLAYER 1"])
      renderer.clear()
      expect(names()).toEqual([])
      expect(labels.every((label) => label.text === "")).toBe(true)
      render(1, 651, 2)
      expect(names()).toEqual(["PLAYER 2"])
    } finally {
      renderer.destroy()
    }
    expect(labels.every((label) => label.destroyed)).toBe(true)
  })
  it("uses plain theme-colored labels, follows interpolation and hides removed players", () => {
    const renderer = motionRenderer()
    const players = [1, 2].map((playerId) => ({
      playerId,
      team: "home" as const,
      shirtName: `PLAYER ${playerId}`,
      x: playerId * 25,
      y: 50,
      velocityXPerTick: 0,
      velocityYPerTick: 0,
    }))
    const current = { tick: 1, ballHolderPlayerId: 1, players }
    const next = { tick: 2, ballHolderPlayerId: 2, players }
    const labels = renderer.container.children.slice(2) as Text[]
    try {
      renderer.renderFrame(interpolateMotionFrame(current, next, 0.5), 0)
      expect(labels[0].text).toBe("PLAYER 1")
      expect(labels[0].y).toBeLessThan(50)
      renderer.renderFrame(interpolateMotionFrame(current, next, 1), 1)
      expect(labels[1].text).toBe("PLAYER 2")
      expect(labels.every((label) => label.visible)).toBe(true)
      renderer.resize(200, 200)
      expect(labels[0].x).toBe(50)
      expect(labels[1].x).toBe(100)
      renderer.updateAppearance({
        home: 0xff0000,
        away: 0x0000ff,
        foreground: 0xffffff,
        nameColor: 0x123456,
      })
      for (const label of labels) {
        expect(label.style.fill).toBe(0x123456)
        expect(label.style.fontWeight).toBe("normal")
        expect(label.style.stroke).toBeNull()
      }
      renderer.renderFrame({ tick: 3, players: [] }, 2)
      expect(labels.every((label) => !label.visible)).toBe(true)
      renderer.renderFrame(
        {
          tick: 4,
          ballHolderPlayerId: 1,
          players: [{ ...players[0], shirtName: "" }],
        },
        3
      )
      expect(labels.every((label) => !label.visible)).toBe(true)
    } finally {
      renderer.destroy()
    }
  })
  it("updates existing and new marker sizes on resize and preserves ball elevation", () => {
    const renderer = motionRenderer()
    try {
      const { marker } = addPlayer(renderer)
      expect(marker.scale.x).toBeCloseTo(14 / 20)
      const names = renderer.container.children.slice(2) as Text[]
      const relativeNameSize = (diameter = 20 * marker.scale.x) =>
        names.map(
          (label) => (Number(label.style.fontSize) * label.scale.x) / diameter
        )
      relativeNameSize().forEach((ratio) => expect(ratio).toBeCloseTo(0.6))
      renderer.resize(800, 400)
      expect(marker.scale.x).toBeCloseTo(18 / 20)
      relativeNameSize().forEach((ratio) => expect(ratio).toBeCloseTo(0.6))
      const frame = {
        tick: 2,
        players: [],
        ball: { x: 50, y: 50, zCentimeters: 300 },
      }
      renderer.renderFrame(frame)
      const ball = renderer.container.children[1] as Sprite
      const ratio = DEFAULT_BALL_RENDER_CONFIG.ballSizeRatio
      expect(ball.width).toBeCloseTo(18 * ratio * (1 + 300 / 900))
      renderer.setBallRenderConfig({
        ...DEFAULT_BALL_RENDER_CONFIG,
        ballSizeRatio: 0.5,
      })
      expect(ball.width).toBeCloseTo(18 * 0.5 * (1 + 300 / 900))
      renderer.setBallRenderConfig(DEFAULT_BALL_RENDER_CONFIG)
      renderer.resize(600, 300)
      relativeNameSize(15).forEach((ratio) => expect(ratio).toBeCloseTo(0.6))
      expect(ball.width).toBeCloseTo(15 * ratio * (1 + 300 / 900))
      const next = addPlayer(renderer, 2).marker
      expect(next.scale.x).toBeCloseTo(15 / 20)
    } finally {
      renderer.destroy()
    }
  })

  it.each(["clear", "remove", "replace", "destroy"] as const)(
    "releases unused graphics contexts on %s",
    (action) => {
      const renderer = motionRenderer()
      const { marker, contexts, playerLayer } = addPlayer(renderer)
      try {
        if (action === "clear") renderer.clear()
        else if (action === "remove")
          renderer.renderFrame({ tick: 2, players: [] })
        else if (action === "replace") addPlayer(renderer, 2)
        else renderer.destroy()
        expect(marker.destroyed).toBe(true)
        expect(contexts.every((context) => context.destroyed)).toBe(
          action !== "replace"
        )
        if (action !== "destroy")
          expect(playerLayer.children).toHaveLength(
            action === "replace" ? 1 : 0
          )
        expect(Texture.EMPTY.destroyed).toBe(false)
      } finally {
        if (action !== "destroy") renderer.destroy()
      }
    }
  )

  it("shares geometry and keeps it alive until the last player is removed", () => {
    const renderer = motionRenderer()
    try {
      const { contexts, playerLayer } = addPlayer(renderer)
      const player = {
        team: "home" as const,
        x: 50,
        y: 50,
        velocityXPerTick: 0,
        velocityYPerTick: 0,
      }
      renderer.renderFrame({
        tick: 2,
        players: [
          { ...player, playerId: 1 },
          { ...player, playerId: 2 },
        ],
      })
      const second = playerLayer.children[1] as Container
      const shared = second.children
        .filter((child): child is Graphics => child instanceof Graphics)
        .map((graphic) => graphic.context)
      expect(shared).toEqual(contexts)
      renderer.renderFrame({ tick: 3, players: [{ ...player, playerId: 2 }] })
      expect(contexts.every((context) => !context.destroyed)).toBe(true)
      renderer.updateAppearance({ home: 0x00ff00, away: 0, foreground: 0 })
      expect(contexts.every((context) => context.destroyed)).toBe(true)
      const updated = second.children
        .filter((child): child is Graphics => child instanceof Graphics)
        .map((graphic) => graphic.context)
      renderer.clear()
      expect(updated.every((context) => context.destroyed)).toBe(true)
    } finally {
      renderer.destroy()
    }
  })

  it("releases every marker context across 100 clear and recreate cycles", () => {
    const renderer = motionRenderer()
    try {
      for (let i = 0; i < 100; i++) {
        const { contexts, playerLayer } = addPlayer(renderer, i)
        renderer.clear()
        expect(playerLayer.children).toHaveLength(0)
        expect(contexts.every((context) => context.destroyed)).toBe(true)
      }
      expect(Texture.EMPTY.destroyed).toBe(false)
    } finally {
      renderer.destroy()
    }
  })
})

describe("parallel live overlays", () => {
  it("only writes the CSS surface when the visible texture changes", () => {
    const write = vi.fn(Reflect.set)
    const surface = { dataset: new Proxy({}, { set: write }) } as HTMLElement
    const texture = new PitchTextureRenderer(surface)
    texture.setEnabled(true)
    expect(surface.dataset.pitchTexture).toBe("stripes")
    texture.setEnabled(true)
    texture.setPattern("stripes")
    expect(write).toHaveBeenCalledTimes(1)
    texture.setEnabled(false)
    texture.setPattern("solid")
    expect(surface.dataset.pitchTexture).toBeUndefined()
    expect(write).toHaveBeenCalledTimes(1)
    texture.setEnabled(true)
    expect(surface.dataset.pitchTexture).toBe("solid")
    texture.destroy()
    expect(surface.dataset.pitchTexture).toBeUndefined()
  })

  it("keeps independent toggles and shares live, playback, suspension and cleanup behavior", () => {
    const layer = () => ({
      setEnabled: vi.fn(),
      renderFrame: vi.fn(),
      clear: vi.fn(),
    })
    const surface = { dataset: {} } as HTMLElement
    const pitchControl = layer()
    const convexHull = layer()
    const setBallRenderEnabled = vi.fn()
    const setBallRenderConfig = vi.fn()
    const setPressureEnabled = vi.fn()
    const renderOnce = vi.fn()
    const playback = {
      active: false,
      updatePlayback: (value: TacticalPlayback | null) => {
        playback.active = value != null
        return true
      },
    }
    // Exercise compositor lifecycle methods without a GPU or live source.
    const renderer: PixiTacticalRenderer = Object.assign(
      Object.create(PixiTacticalRenderer.prototype),
      {
        liveMode: false,
        panelActive: true,
        pitchTextureEnabled: false,
        pitchControlEnabled: false,
        convexHullEnabled: false,
        pressureCountdownEnabled: false,
        ballRenderConfig: DEFAULT_BALL_RENDER_CONFIG,
        pitchTextureRenderer: new PitchTextureRenderer(surface),
        pitchControlRenderer: pitchControl,
        convexHullRenderer: convexHull,
        playbackRenderer: playback,
        renderOnce,
        motionRenderer: {
          clearPressure: vi.fn(),
          setPressureEnabled,
          setBallRenderEnabled,
          setBallRenderConfig,
          container: { visible: false },
          clear: vi.fn(),
          renderFrame: vi.fn(),
        },
        markerReveals: new Map(),
        scheduler: {
          removeTask: vi.fn(),
          suspend: vi.fn(),
          invalidate: vi.fn(),
        },
        setBaseLayersVisible: vi.fn(),
        scheduleAnimationFrame: vi.fn(),
      }
    )
    const expectEnabled = (
      pitch: boolean,
      hull: boolean,
      ball: boolean,
      texture?: PitchTexturePattern
    ) => {
      expect(surface.dataset.pitchTexture).toBe(texture)
      expect(setBallRenderEnabled).toHaveBeenLastCalledWith(ball)
      expect(pitchControl.setEnabled).toHaveBeenLastCalledWith(pitch)
      expect(convexHull.setEnabled).toHaveBeenLastCalledWith(hull)
    }
    renderer.setPitchTexturePattern("checkerboard")
    renderer.setPitchTextureEnabled(true)
    expect(renderOnce).not.toHaveBeenCalled()
    renderer.setBallRenderEnabled(true)
    renderer.setPitchControlEnabled(true)
    renderer.setConvexHullEnabled(true)
    expectEnabled(false, false, false)
    renderer.setPressureCountdownEnabled(true)
    expect(setPressureEnabled).toHaveBeenLastCalledWith(false)
    renderer.setLiveMode(true)
    expectEnabled(true, true, true, "checkerboard")
    expect(setPressureEnabled).toHaveBeenLastCalledWith(true)
    renderer.setPressureCountdownEnabled(false)
    expect(setPressureEnabled).toHaveBeenLastCalledWith(false)
    renderer.setPressureCountdownEnabled(true)
    expect(setPressureEnabled).toHaveBeenLastCalledWith(true)
    renderer.setPitchTextureEnabled(false)
    expectEnabled(true, true, true)
    renderer.setPitchTextureEnabled(true)
    renderer.setPitchControlEnabled(false)
    expectEnabled(false, true, true, "checkerboard")
    renderer.setConvexHullEnabled(false)
    expectEnabled(false, false, true, "checkerboard")
    renderer.setConvexHullEnabled(true)
    renderer.setBallRenderEnabled(false)
    renderer.setPitchTexturePattern("solid")
    expectEnabled(false, true, false, "solid")
    renderer.setBallRenderEnabled(true)
    renderer.setPitchControlEnabled(true)
    renderer.updatePlayback({
      id: "test",
      team: "home",
      range: { startTick: 0, endTick: 0 },
      frames: [{ tick: 0, players: [] }],
      overlays: [],
    })
    expectEnabled(false, false, false)
    expect(setPressureEnabled).toHaveBeenLastCalledWith(false)
    renderer.setConvexHullEnabled(false)
    renderer.setConvexHullEnabled(true)
    renderer.setPitchTexturePattern("stripes")
    expectEnabled(false, false, false)
    renderer.updatePlayback(null)
    expectEnabled(true, true, true, "stripes")
    expect(setPressureEnabled).toHaveBeenLastCalledWith(true)
    const frame = { tick: 1, players: [] }
    renderer.renderMotionFrame(frame)
    expect(pitchControl.renderFrame).toHaveBeenLastCalledWith(frame)
    expect(convexHull.renderFrame).toHaveBeenLastCalledWith(frame)
    renderer.clearLiveOverlays()
    expect(surface.dataset.pitchTexture).toBe("stripes")
    expect(pitchControl.clear).toHaveBeenCalledTimes(1)
    expect(convexHull.clear).toHaveBeenCalledTimes(1)
    renderer.setPanelActive(false)
    expectEnabled(false, false, false)
    expect(setPressureEnabled).toHaveBeenLastCalledWith(false)
    expect(pitchControl.clear).toHaveBeenCalledTimes(2)
    expect(convexHull.clear).toHaveBeenCalledTimes(2)
    renderer.setPanelActive(true)
    expectEnabled(true, true, true, "stripes")
    expect(setPressureEnabled).toHaveBeenLastCalledWith(true)
    renderer.setLiveMode(false)
    expectEnabled(false, false, false)
    expect(setPressureEnabled).toHaveBeenLastCalledWith(false)
    expect(pitchControl.clear).toHaveBeenCalledTimes(3)
    expect(convexHull.clear).toHaveBeenCalledTimes(3)
    renderer.setBallRenderConfig(DEFAULT_BALL_RENDER_CONFIG)
    expect(setBallRenderConfig).not.toHaveBeenCalled()
    const ballConfig = {
      ...DEFAULT_BALL_RENDER_CONFIG,
      rollPixelsPerRadian: 14,
    }
    renderer.setBallRenderConfig(ballConfig)
    expect(setBallRenderConfig).toHaveBeenLastCalledWith(ballConfig)
  })
})

describe("event reveal suspension", () => {
  it("keeps static lines hidden when a reveal callback runs during playback", () => {
    const baseLayers = new Container()
    const trajectoryLayer = new Container()
    const shotChainLayer = new Container()
    const markerLayer = new Container()
    const selectionLayer = new Container()
    baseLayers.addChild(
      trajectoryLayer,
      shotChainLayer,
      markerLayer,
      selectionLayer
    )
    const renderer = Object.assign(
      Object.create(PixiTacticalRenderer.prototype),
      {
        baseLayers,
        trajectoryLayer,
        shotChainLayer,
        markerLayer,
        selectionLayer,
        selectedShotId: "shot",
        chainMarkerByEventId: new Map(),
      }
    )
    try {
      renderer.setBaseLayersVisible(false)
      renderer.syncShotChainReveal()
      expect(shotChainLayer.visible).toBe(true)
      expect(baseLayers.visible).toBe(false)
      expect(shotChainLayer.parent).toBe(baseLayers)
      renderer.setBaseLayersVisible(true)
      expect(baseLayers.visible).toBe(true)
      expect(shotChainLayer.visible).toBe(true)
      renderer.selectedShotId = null
      renderer.syncShotChainReveal()
      renderer.setBaseLayersVisible(false)
      renderer.setBaseLayersVisible(true)
      expect(shotChainLayer.visible).toBe(false)
    } finally {
      baseLayers.destroy({ children: true })
    }
  })
  it("resumes an interrupted reveal and returns to an idle scheduler", () => {
    let id = 0
    const callbacks = new Map<number, FrameRequestCallback>()
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      callbacks.set(++id, callback)
      return id
    })
    vi.stubGlobal("cancelAnimationFrame", (key: number) => {
      callbacks.delete(key)
    })
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) })
    vi.stubGlobal("document", {
      documentElement: { appendChild: vi.fn() },
      createElement: (tag: string) =>
        tag === "canvas"
          ? { getContext: () => ({}) }
          : { style: {}, setAttribute: vi.fn(), remove: vi.fn() },
    })
    vi.stubGlobal("getComputedStyle", () => ({
      color: "",
      fontFamily: "sans-serif",
      getPropertyValue: () => "",
    }))
    const container = new Container()
    const record = {
      container,
      point: { id: "event" },
      revealProgress: 0.4,
      historical: false,
    }
    // Use real Pixi containers and compositor methods, with a fake GPU backend.
    const renderer = Object.assign(
      Reflect.construct(PixiTacticalRenderer, [
        { render: vi.fn(), destroy: vi.fn() },
        { appendChild: vi.fn() },
        { dataset: {} },
        100,
        100,
        { homeColor: "red", awayColor: "blue", tokens: {} },
        Texture.EMPTY,
        () => "",
      ]),
      {
        markerReveals: new Map([[record, { startedAt: 0 }]]),
        trajectoryByEventId: new Map(),
        syncShotChainReveal: vi.fn(),
        applyMarkerScale: vi.fn(),
      }
    )
    try {
      renderer.scheduleAnimationFrame()
      expect(callbacks.size).toBe(1)
      renderer.setPanelActive(false)
      expect(callbacks.size).toBe(0)
      expect(record.revealProgress).toBe(0.4)
      renderer.setPanelActive(true)
      renderer.setPanelActive(true)
      renderer.animateMarkerVisibility(record, true)
      expect(callbacks.size).toBe(1)
      const [key, callback] = [...callbacks][0]
      callbacks.delete(key)
      callback(1000)
      expect(record.revealProgress).toBe(1)
      expect(renderer.markerReveals.size).toBe(0)
      expect(callbacks.size).toBe(0)
      expect(renderer.scheduler.activeRAF).toBe(0)
    } finally {
      renderer.destroy()
      container.destroy()
      vi.unstubAllGlobals()
    }
  })
})
