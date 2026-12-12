import { afterEach, expect, it, vi } from "vitest"
import { useRealtimeMatch as connectLive } from "@/api/realtimeMatch"
import { frame, replayFixture } from "./replay/replayTestFixtures"

const { setMatch } = vi.hoisted(() => ({ setMatch: vi.fn() }))

let cleanup: (() => void) | undefined
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useEffect: (effect: () => (() => void) | undefined) => {
    cleanup = effect()
  },
  useState: () => [null, setMatch],
  useRef: (current: unknown) => ({ current }),
}))

afterEach(() => {
  cleanup?.()
  setMatch.mockClear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function connect(reply?: (path: string, url: URL) => unknown) {
  vi.useFakeTimers()
  vi.stubGlobal("window", globalThis)
  const requests: string[] = []
  vi.stubGlobal("fetch", async (url: string) => {
    const path = new URL(url).pathname
    requests.push(path)
    if (reply) return Response.json(reply(path, new URL(url)))
    return Response.json(path.endsWith("/frames") ? { frames: [] } : null)
  })
  const socket = { onopen: () => {}, close: () => {} }
  vi.stubGlobal("WebSocket", class { constructor() { return socket } })
  connectLive(true, "http://127.0.0.1")
  socket.onopen()
  return requests
}

it("counts one initial read and sixty waiting syncs in a minute", async () => {
  const requests = connect()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(requests.filter((p) => p.endsWith("/current"))).toHaveLength(1)
  expect(requests.filter((p) => p.endsWith("/meta"))).toHaveLength(61)
  expect(requests.filter((p) => p.endsWith("/frames"))).toHaveLength(61)
  expect(requests).toHaveLength(123)
})

it("keeps syncing with fallback dimensions and replaces them when venue metadata arrives", async () => {
  let ready = false
  const fromTicks: string[] = []
  const raw = { ...frame(1), halfPitchWidth: 0, halfPitchLength: 0 }
  const metadata = { ...replayFixture().metadata, halfPitchWidth: undefined, halfPitchLength: undefined }
  const requests = connect((path, url) => {
    if (path.endsWith("/meta")) return ready
      ? { ...metadata, halfPitchWidth: 34, halfPitchLength: 52.5 }
      : metadata
    if (path.endsWith("/current")) return raw
    if (path.endsWith("/frames")) {
      fromTicks.push(url.searchParams.get("fromTick")!)
      return { matchId: "fixture", status: "live", frames: [raw] }
    }
    return null
  })
  await vi.advanceTimersByTimeAsync(10_000)
  expect(requests.filter((p) => p.endsWith("/frames"))).toHaveLength(11)
  expect(fromTicks.slice(1)).toEqual(Array(10).fill("1"))
  expect(setMatch.mock.lastCall?.[0].value.pitchDimensions).toEqual({ width: 68.625, length: 100.65 })
  ready = true
  await vi.advanceTimersByTimeAsync(1_000)
  expect(requests.filter((p) => p.endsWith("/frames"))).toHaveLength(12)
  expect(setMatch.mock.lastCall?.[0].value.pitchDimensions).toEqual({ width: 68, length: 105 })
})

it("recovers when only legacy frames gain valid dimensions", async () => {
  let ready = false
  const metadata = { ...replayFixture().metadata, halfPitchWidth: undefined, halfPitchLength: undefined }
  const requests = connect((path) => {
    const raw = { ...frame(ready ? 2 : 1), halfPitchWidth: ready ? 36 : 0, halfPitchLength: ready ? 54 : 0 }
    if (path.endsWith("/meta")) return metadata
    if (path.endsWith("/current")) return raw
    if (path.endsWith("/frames")) return { matchId: "fixture", status: "ended", frames: [raw] }
    return null
  })
  await vi.advanceTimersByTimeAsync(1000)
  expect(setMatch.mock.lastCall?.[0].value.pitchDimensions).toEqual({ width: 68.625, length: 100.65 })
  ready = true
  await vi.advanceTimersByTimeAsync(1000)
  expect(requests.filter((p) => p.endsWith("/frames"))).toHaveLength(3)
  expect(setMatch.mock.lastCall?.[0].value.pitchDimensions).toEqual({ width: 72, length: 108 })
})
