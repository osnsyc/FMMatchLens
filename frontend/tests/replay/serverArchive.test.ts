import { afterEach, describe, expect, it, vi } from "vitest"
import { V1Client } from "@/api/v1Client"
import type { Capabilities } from "@/api/v1.types"
const api = new V1Client("http://localhost:16726", {} as Capabilities, true)
import { fetchServerArchive } from "@/api/serverArchive"
import { parseLocalArchive } from "@/api/localArchive"
import { replayFixture } from "./replayTestFixtures"

vi.mock("@/api/localArchive", () => ({ parseLocalArchive: vi.fn() }))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

function setup() {
  const fixture = replayFixture()
  const parsed = {
    archive: fixture.summary,
    metadata: fixture.metadata,
    metadataTimeline: fixture.metadataTimeline,
    frames: fixture.frames,
  }
  vi.mocked(parseLocalArchive).mockResolvedValue(parsed)
  const bytes = new Uint8Array([1, 2, 3]).buffer
  const arrayBuffer = vi.fn().mockResolvedValue(bytes)
  const json = vi.fn()
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    arrayBuffer,
    json,
    headers: new Headers({
      "X-Archive-File-Name": encodeURIComponent("比赛.fmlens"),
    }),
  })
  vi.stubGlobal("fetch", fetchMock)
  const controller = new AbortController()
  return { parsed, bytes, arrayBuffer, json, fetchMock, controller }
}

describe("server archive binary loading", () => {
  it("downloads once and passes the original buffer to the local parser", async () => {
    const test = setup()
    const result = await fetchServerArchive(api,
      "archive-42",
      test.controller.signal
    )
    expect(test.fetchMock).toHaveBeenCalledExactlyOnceWith(
      "http://localhost:16726/api/v1/archives/archive-42/file",
      expect.objectContaining({ signal: test.controller.signal })
    )
    expect(test.json).not.toHaveBeenCalled()
    expect(parseLocalArchive).toHaveBeenCalledExactlyOnceWith(
      test.bytes,
      "比赛.fmlens"
    )
    expect(result.parsed).toBe(test.parsed)
    expect(result.summary.matchId).toBe("archive-42")
    expect(result.parsed.archive.matchId).toBe(test.parsed.archive.matchId)
    expect(result.summary.homeName).toBe(test.parsed.metadata.home.name)
  })

  it("does not decode a failed HTTP response", async () => {
    const test = setup()
    test.fetchMock.mockResolvedValue({ ok: false, status: 404 })
    await expect(
      fetchServerArchive(api, "missing", test.controller.signal)
    ).rejects.toThrow("404")
    expect(parseLocalArchive).not.toHaveBeenCalled()
  })

  it("stops before decoding when a download is superseded", async () => {
    const test = setup()
    test.arrayBuffer.mockImplementation(async () => {
      test.controller.abort()
      return test.bytes
    })
    await expect(
      fetchServerArchive(api, "archive-42", test.controller.signal)
    ).rejects.toMatchObject({ name: "AbortError" })
    expect(parseLocalArchive).not.toHaveBeenCalled()
  })

  it("uses a fallback filename and propagates binary parser failures", async () => {
    const test = setup()
    test.fetchMock.mockResolvedValue({
      ok: true,
      headers: new Headers(),
      arrayBuffer: test.arrayBuffer,
    })
    const error = new Error("Unsupported archive structure")
    vi.mocked(parseLocalArchive).mockRejectedValue(error)
    await expect(
      fetchServerArchive(api, "archive-42", test.controller.signal)
    ).rejects.toBe(error)
    expect(parseLocalArchive).toHaveBeenCalledWith(
      test.bytes,
      "archive-42.fmlens"
    )
  })
})
