import { assert, describe, expect, it } from "vitest"
import { disconnectStartupFeed, getStartupDiagnosis, parseStartupSnapshot } from "@/api/pluginStartup"

const snapshot = {
  configuration: { status: "passed", reason: null },
  hook: { status: "passed" },
  stages: { status: "skipped", reason: "detailedCaptureDisabled" },
  portraits: { status: "passed" },
  settings: {
    logMode: "release",
    captureNonLiveMatches: false,
    captureNonFirstTeams: false,
    captureDetailedMatches: false,
    enableSqliteDatabase: true,
  },
}

describe("plugin startup checks", () => {
  it("clears every check on disconnect, including database steps, across repeated failures", () => {
    const startup = parseStartupSnapshot({
      ...snapshot,
      database: { status: "passed" },
      databaseDetails: Object.fromEntries(["open", "backup", "migration", "indexing", "cleanup"].map(step => [step, { status: "passed" }])),
    })
    assert.ok(startup)
    const disconnected = disconnectStartupFeed({ connection: "connected", startup })
    expect(disconnected).toEqual({ connection: "disconnected", settings: startup.settings })
    expect(disconnected?.startup).toBeUndefined()
    expect(disconnectStartupFeed(disconnected)).toEqual(disconnected)
    expect(disconnectStartupFeed(undefined)).toBeUndefined()
  })
  it("parses detailed database steps and tolerates missing details from older plugins", () => {
    const databaseDetails = {
      open: { status: "passed" },
      backup: { status: "skipped" },
      migration: { status: "passed" },
      indexing: { status: "pending", reason: "databaseProcessing" },
      cleanup: { status: "pending" },
    }
    expect(parseStartupSnapshot({ ...snapshot, databaseDetails })?.databaseDetails).toEqual(databaseDetails)
    expect(parseStartupSnapshot(snapshot)?.databaseDetails).toBeUndefined()
    expect(parseStartupSnapshot({ ...snapshot, databaseDetails: { open: { status: "passed" } } })?.databaseDetails).toBeUndefined()
  })
  it.each([
    [{ status: "skipped", reason: "databaseDisabled" }, "databaseDisabled"],
    [{ status: "pending", reason: "requiresHook" }, "databaseWaiting"],
    [{ status: "pending", reason: "databaseProcessing" }, "databaseProcessing"],
    [{ status: "failed", reason: "databaseFailed" }, "databaseFailed"],
    [{ status: "passed" }, "ready"],
  ])("distinguishes database state %j", (database, diagnosis) => {
    const startup = parseStartupSnapshot({ ...snapshot, database })
    assert.ok(startup)
    expect(startup.database).toEqual(database)
    expect(getStartupDiagnosis(true, { connection: "connected", startup })).toBe(diagnosis)
  })

  it("uses effective settings and treats an optional skipped stage as ready", () => {
    const startup = parseStartupSnapshot(snapshot)
    assert.ok(startup)
    expect(startup.settings).toEqual(snapshot.settings)
    expect(
      getStartupDiagnosis(true, { connection: "connected", startup })
    ).toBe("ready")
  })

  it("prioritizes an unsupported game build over optional checks", () => {
    const startup = parseStartupSnapshot({
      ...snapshot,
      hook: { status: "failed", reason: "unsupportedGame" },
      stages: { status: "blocked", reason: "requiresHook" },
      portraits: { status: "failed", reason: "portraitApiUnavailable" },
    })
    assert.ok(startup)
    expect(startup.stages.status).toBe("blocked")
    expect(
      getStartupDiagnosis(true, { connection: "connected", startup })
    ).toBe("unsupportedGame")
    expect(
      getStartupDiagnosis(true, { connection: "disconnected" })
    ).toBe("disconnected")
  })

  it("keeps an older or malformed feed out of the verified state", () => {
    expect(
      parseStartupSnapshot({ ...snapshot, hook: { status: "success" } })
    ).toBeUndefined()
    expect(getStartupDiagnosis(true, { connection: "unavailable" })).toBe(
      "updatePlugin"
    )
  })
})
