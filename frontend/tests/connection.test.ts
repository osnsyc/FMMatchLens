import { afterEach, expect, it, vi } from "vitest"
import { useConnection } from "@/api/useConnection"

const state = vi.hoisted(() => ({
  get: undefined as (() => { analysis: boolean } | undefined) | undefined,
  cleanup: undefined as (() => void) | undefined,
}))
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useMemo: (factory: () => unknown) => factory(),
  useSyncExternalStore: (_subscribe: unknown, get: typeof state.get) => {
    state.get = get
    return get!()
  },
  useEffect: (effect: () => (() => void) | undefined) => {
    state.cleanup = effect()
  },
}))
afterEach(() => {
  state.cleanup?.()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
it("connects automatically with compact frames despite an old full-profile preference", async () => {
  vi.stubGlobal("localStorage", { getItem: () => "full" })
  const fetcher = vi.fn<typeof fetch>(async () =>
    Response.json({ apiVersion: "v1", live: true, profiles: ["full", "analysis"] })
  )
  vi.stubGlobal("fetch", fetcher)
  useConnection("http://127.0.0.1:16726", true)
  await vi.waitFor(() => expect(state.get?.()?.analysis).toBe(true))
  expect(fetcher.mock.calls[0][0]).toBe(
    "http://127.0.0.1:16726/api/v1/capabilities"
  )
})
it.each(["offline", "missing route"])("connects when the plugin becomes available after %s", async (failure) => {
  vi.useFakeTimers()
  const fetcher = vi.fn<typeof fetch>(async () =>
    Response.json({ apiVersion: "v1", live: true, profiles: ["full", "analysis"] })
  )
  if (failure === "offline") fetcher.mockRejectedValueOnce(new TypeError("Failed to fetch"))
  else fetcher.mockResolvedValueOnce(new Response(null, { status: 404 }))
  vi.stubGlobal("fetch", fetcher)
  useConnection("http://127.0.0.1:16726", true)
  await vi.advanceTimersByTimeAsync(0)
  expect(state.get?.()).toBeUndefined()
  await vi.advanceTimersByTimeAsync(2000)
  expect(state.get?.()?.analysis).toBe(true)
  expect(fetcher.mock.calls).toEqual([
    ["http://127.0.0.1:16726/api/v1/capabilities", expect.anything()],
    ["http://127.0.0.1:16726/api/v1/capabilities", expect.anything()],
  ])
})

it("cancels pending retries when the connection is stopped", async () => {
  vi.useFakeTimers()
  const fetcher = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"))
  vi.stubGlobal("fetch", fetcher)
  useConnection("http://127.0.0.1:16726", true)
  await vi.advanceTimersByTimeAsync(0)
  state.cleanup?.()
  await vi.advanceTimersByTimeAsync(30000)
  expect(fetcher).toHaveBeenCalledTimes(1)
})
