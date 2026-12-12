import { afterEach, expect, it, vi } from "vitest"
import { useRealtimeMatch } from "@/api/realtimeMatch"
import type { LiveSink } from "@/api/liveClient"
import type { V1Client, Batch } from "@/api/v1Client"
import { frame, replayFixture } from "./replay/replayTestFixtures"

const state = vi.hoisted(() => ({
  setMatch: vi.fn(),
  sink: undefined as LiveSink | undefined,
  cleanup: undefined as (() => void) | undefined,
}))
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useEffect: (effect: () => () => void) => {
    state.cleanup = effect()
  },
  useState: () => [null, state.setMatch],
  useRef: (current: unknown) => ({ current }),
}))
vi.mock("@/api/liveClient", async (original) => ({
  ...(await original<typeof import("@/api/liveClient")>()),
  connectV1: (_: unknown, sink: LiveSink) => {
    state.sink = sink
    return () => {}
  },
}))
afterEach(() => {
  state.cleanup?.()
  state.setMatch.mockClear()
})

it("does not replace a newer WS correction with an older same-tick history frame", () => {
  useRealtimeMatch(true, "http://127.0.0.1", undefined, {} as V1Client)
  const old = { ...frame(7), sequence: 100 }
  const latest = { ...old, sequence: 101, home: { ...old.home, goals: 1 } }
  state.sink!.reset(old.matchId)
  state.sink!.current(latest)
  expect(state.setMatch.mock.lastCall?.[0].value.score.home).toBe(1)
  state.sink!.page({
    frames: [old],
    rows: [{ operation: "append", frameRevision: "1" }],
    last: true,
  } as Batch)
  expect(state.setMatch.mock.lastCall?.[0].value.score.home).toBe(1)
})

it("uses fallback pitch dimensions until v1 venue metadata arrives", () => {
  useRealtimeMatch(true, "http://127.0.0.1", undefined, {} as V1Client)
  const raw = { ...frame(7), halfPitchWidth: 0, halfPitchLength: 0 }
  state.sink!.reset(raw.matchId)
  state.sink!.current(raw)
  expect(state.setMatch.mock.lastCall?.[0].value.pitchDimensions).toEqual({
    width: 68.625,
    length: 100.65,
  })
  state.sink!.metadata({
    ...replayFixture().metadata,
    matchId: raw.matchId,
    halfPitchWidth: 36,
    halfPitchLength: 54,
  })
  expect(state.setMatch.mock.lastCall?.[0].value.pitchDimensions).toEqual({
    width: 72,
    length: 108,
  })
})
