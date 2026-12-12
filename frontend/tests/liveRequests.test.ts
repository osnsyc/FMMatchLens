import { afterEach, expect, it, vi } from "vitest"
import { useRealtimeMatch as connectLive } from "@/api/realtimeMatch"

let cleanup: (() => void) | undefined
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useEffect: (effect: () => (() => void) | undefined) => {
    cleanup = effect()
  },
  useState: () => [null, vi.fn()],
  useRef: (current: unknown) => ({ current }),
}))

afterEach(() => {
  cleanup?.()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function connect() {
  vi.useFakeTimers()
  vi.stubGlobal("window", globalThis)
  const requests: string[] = []
  vi.stubGlobal("fetch", async (url: string) => {
    const path = new URL(url).pathname
    requests.push(path)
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
