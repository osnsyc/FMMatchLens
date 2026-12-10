import { afterEach, expect, it, vi } from "vitest"
import { isNewerVersion } from "../src/api/versionCheck"

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

it.each([
  ["v0.10.0", "0.9.1", true],
  ["v1.0.0", "0.9.1", true],
  ["v0.9.2", "0.9.1", true],
  ["v0.9.1", "0.9.1", false],
  ["v0.8.10", "0.9.1", false],
  ["v0.9.2-beta", "0.9.1", false],
  ["invalid", "0.9.1", false],
])("compares %s against %s", (latest, current, expected) => {
  expect(isNewerVersion(latest, current)).toBe(expected)
})

it("shares the startup request across callers", async () => {
  vi.stubGlobal("__APP_VERSION__", "0.9.1")
  const fetch = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ tag_name: "v0.10.0" }),
  })
  vi.stubGlobal("fetch", fetch)
  const { checkForUpdate } = await import("../src/api/versionCheck")
  expect(await Promise.all([checkForUpdate(), checkForUpdate()])).toEqual([true, true])
  expect(await checkForUpdate()).toBe(true)
  expect(fetch).toHaveBeenCalledTimes(1)
})

it.each(["network", "http", "malformed"])("silently handles %s errors without retrying", async (failure) => {
  const fetch = failure === "network"
    ? vi.fn().mockRejectedValue(new Error("offline"))
    : vi.fn().mockResolvedValue({
        ok: failure !== "http",
        json: async () => ({ tag_name: 123 }),
      })
  vi.stubGlobal("fetch", fetch)
  const { checkForUpdate } = await import("../src/api/versionCheck")
  expect(await checkForUpdate()).toBe(false)
  expect(await checkForUpdate()).toBe(false)
  expect(fetch).toHaveBeenCalledTimes(1)
})
