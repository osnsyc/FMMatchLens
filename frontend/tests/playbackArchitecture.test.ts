import { describe, expect, it, vi } from "vitest"
import {
  playbackContextEvents,
  playbackEventNeighbors,
  TacticalPlaybackController,
} from "@/components/tactical/playback/core/playbackRange"
import {
  TacticalPlaybackFrameSource,
  withPlaybackContext,
} from "@/components/tactical/playback/core/frameProjector"
import type { RealtimeFrame } from "@/api/realtimeMatch"
import type { TacticalEventPoint } from "@/types/match"

import { activePlaybackOverlays } from "@/components/tactical/playback/core/overlayTimeline"
import type { PlaybackOverlay } from "@/components/tactical/playback/core/types"

describe("playback event context", () => {
  const events = Array.from(
    { length: 30 },
    (_, index) =>
      ({ id: String(index), tick: index * 10 }) as TacticalEventPoint
  )
  it("includes the clip's events with five neighbors on each side", () => {
    expect(
      playbackContextEvents(events, { startTick: 100, endTick: 120 }, [
        "10",
        "12",
      ]).map((event) => event.id)
    ).toEqual(events.slice(5, 18).map((event) => event.id))
  })
  it("clamps at match boundaries and retains explicit events outside the fitted frame range", () => {
    expect(
      playbackContextEvents(events, { startTick: 0, endTick: 10 }, ["0"]).map(
        (event) => event.id
      )
    ).toEqual(events.slice(0, 7).map((event) => event.id))
    expect(
      playbackContextEvents(events, { startTick: 280, endTick: 290 }, [
        "29",
      ]).map((event) => event.id)
    ).toEqual(events.slice(23).map((event) => event.id))
    expect(
      playbackContextEvents(events, { startTick: 95, endTick: 96 }, ["10"])
    ).toEqual(events.slice(5, 16))
    expect(
      playbackContextEvents([], { startTick: 0, endTick: 10 }, [])
    ).toEqual([])
  })
  it("limits context to 30 seconds on each side, without truncating the core clip", () => {
    const sparse = [0, 79, 80, 150, 200, 400, 470, 520, 521, 900].map(
      (tick) => ({ id: String(tick), tick }) as TacticalEventPoint
    )
    expect(
      playbackContextEvents(sparse, { startTick: 200, endTick: 400 }, [
        "200",
        "400",
      ]).map((event) => event.tick)
    ).toEqual([80, 150, 200, 400, 470, 520])
  })
})

describe("playback resource bounds", () => {
  it("notifies only at event transitions and reuses highlights for pause/speed updates", () => {
    const events = [
      { id: "a", tick: 10, completionTick: 20 },
      { id: "b", tick: 15 },
      { id: "c", tick: 30 },
    ] as TacticalEventPoint[]
    const controller = new TacticalPlaybackController(events)
    const listener = vi.fn()
    const unsubscribe = controller.subscribe(listener)
    controller.publish(10, true, 1)
    const first = controller.getSnapshot()
    for (let tick = 10.1; tick < 15; tick += 0.1)
      controller.publish(tick, true, 1)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(controller.getSnapshot()).toBe(first)
    controller.publish(15, true, 1)
    expect(controller.getSnapshot().activeEventIds).toEqual(["a", "b"])
    controller.publish(20, true, 1)
    expect(controller.getSnapshot().activeEventIds).toEqual(["b"])
    const highlight = controller.getSnapshot().activeEventIds
    controller.publish(21, false, 1)
    controller.publish(21, false, 2)
    expect(controller.getSnapshot().activeEventIds).toBe(highlight)
    controller.publish(12, false, 2)
    expect(controller.getSnapshot().activeEventIds).toEqual(["a"])
    unsubscribe()
    listener.mockClear()
    controller.publish(30, false, 2)
    expect(listener).not.toHaveBeenCalled()
  })
  it("does not project the original clip again when adding event context", () => {
    const frames = [200, 201, 202].map((tick) => ({ tick, players: [] }))
    const result = withPlaybackContext(
      {
        id: "core",
        team: "home",
        range: { startTick: 200, endTick: 202 },
        frames,
        overlays: [],
      },
      [
        { id: "core", tick: 200 },
        { id: "later", tick: 900 },
      ] as TacticalEventPoint[]
    )
    expect(result?.frames).toBe(frames)
    expect(result?.navigationRange).toEqual({ startTick: 200, endTick: 202 })
  })
  it("loads only missing ranges, projects each frame once and reuses cached frame objects", async () => {
    const initial = [10, 11, 12].map((tick) => ({ tick, players: [] }))
    const load = vi.fn(
      async (from: number, to: number) =>
        Array.from({ length: to - from + 1 }, (_, i) => ({
          tick: from + i,
        })) as RealtimeFrame[]
    )
    const project = vi.fn((raw: readonly RealtimeFrame[]) =>
      raw.map(({ tick }) => ({ tick, players: [] }))
    )
    const source = new TacticalPlaybackFrameSource(
      initial,
      { startTick: 0, endTick: 132 },
      load,
      project
    )
    const signal = new AbortController().signal
    expect(source.cachedFrameCount).toBe(3)
    const window = await source.ensure(8, 14, signal)
    expect(load.mock.calls).toEqual([
      [8, 9, expect.any(AbortSignal)],
      [13, 14, expect.any(AbortSignal)],
    ])
    expect(window?.frames.find((frame) => frame.tick === 10)).toBe(initial[0])
    expect(
      project.mock.calls.flatMap(([raw]) => raw.map((frame) => frame.tick))
    ).toEqual([8, 9, 13, 14])
    await source.ensure(8, 14, signal)
    expect(load).toHaveBeenCalledTimes(2)
    await source.ensure(8, 900, signal)
    expect(load.mock.calls.at(-1)?.slice(0, 2)).toEqual([15, 132])
    expect(source.cachedFrameCount).toBe(125)
    source.dispose()
    expect(source.cachedFrameCount).toBe(0)
    expect(source.getWindow(10)).toBeUndefined()
  })
  it("aborts pending loads and discards late results when disposed", async () => {
    let resolve!: (frames: readonly RealtimeFrame[]) => void
    let signal!: AbortSignal
    const project = vi.fn(() => [])
    const source = new TacticalPlaybackFrameSource(
      [{ tick: 10, players: [] }],
      { startTick: 0, endTick: 20 },
      (_from, _to, requestSignal) => {
        signal = requestSignal
        return new Promise((done) => {
          resolve = done
        })
      },
      project
    )
    const pending = source.ensure(15, 20, new AbortController().signal)
    source.dispose()
    expect(signal.aborted).toBe(true)
    resolve([{ tick: 15 }] as RealtimeFrame[])
    await expect(pending).rejects.toMatchObject({ name: "AbortError" })
    expect(project).not.toHaveBeenCalled()
    expect(source.cachedFrameCount).toBe(0)
  })
})

describe("playback event navigation", () => {
  const events = [
    { id: "before", tick: 10 },
    { id: "first", tick: 20 },
    { id: "middle", tick: 30 },
    { id: "last", tick: 40 },
    { id: "after", tick: 50 },
  ]
  it("steps behind the current or just-completed event, including between events", () => {
    for (const tick of [30, 31, 39]) {
      const neighbors = playbackEventNeighbors(events, tick)
      expect(neighbors.previous?.id).toBe("first")
      expect(neighbors.next?.id).toBe("last")
    }
    expect(playbackEventNeighbors(events, 9)).toEqual({
      previous: undefined,
      next: events[0],
    })
    expect(playbackEventNeighbors(events, 19).previous).toBeUndefined()
    expect(playbackEventNeighbors(events, 55)).toEqual({
      previous: events[3],
      next: undefined,
    })
  })
  it("treats simultaneous events as one animation position", () => {
    expect(
      playbackEventNeighbors(
        [events[0], events[1], { id: "same-tick", tick: 20 }, events[2]],
        25
      )
    ).toEqual({ previous: events[0], next: events[2] })
  })
})

describe("playback overlay timeline", () => {
  const overlays: PlaybackOverlay[] = [
    {
      id: "zone",
      kind: "region",
      timing: {
        fromTick: 10,
        toTick: 20,
        enter: "fade",
        exit: "fade",
        transitionTicks: 2,
      },
      geometry: { shape: "circle", x: 50, y: 50, radius: 10 },
    },
    {
      id: "player-label",
      kind: "label",
      variant: "entity",
      timing: { fromTick: 12 },
      anchor: { target: "player", playerId: 7 },
      title: { key: "playback.player", defaultValue: "Player" },
    },
  ]

  it("filters overlays by tick and keeps an open-ended overlay active", () => {
    expect(activePlaybackOverlays(overlays, 9)).toEqual([])
    expect(
      activePlaybackOverlays(overlays, 12).map(({ overlay }) => overlay.id)
    ).toEqual(["zone", "player-label"])
    expect(
      activePlaybackOverlays(overlays, 30).map(({ overlay }) => overlay.id)
    ).toEqual(["player-label"])
  })

  it("calculates declarative enter and exit transitions", () => {
    expect(activePlaybackOverlays(overlays, 10)[0]).toMatchObject({
      opacity: 0,
      scale: 1,
    })
    expect(activePlaybackOverlays(overlays, 11)[0]?.opacity).toBeCloseTo(0.5)
    expect(activePlaybackOverlays(overlays, 19)[0]?.opacity).toBeCloseTo(0.5)
  })
})
