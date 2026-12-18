export const startupChecks = [
  "configuration",
  "hook",
  "stages",
  "portraits",
  "database",
] as const
const startupStatuses = [
  "pending",
  "passed",
  "failed",
  "skipped",
  "warning",
  "blocked",
] as const
export const databaseStartupSteps = [
  "open",
  "backup",
  "migration",
  "indexing",
  "cleanup",
] as const

type StartupStatus = (typeof startupStatuses)[number]
type StartupCheck = { status: StartupStatus; reason?: string }
type StartupSettings = {
  logMode: "release" | "debug"
  captureNonLiveMatches: boolean
  captureNonFirstTeams: boolean
  captureDetailedMatches: boolean
  enableSqliteDatabase: boolean
}

export type StartupSnapshot = Record<
  Exclude<(typeof startupChecks)[number], "database">,
  StartupCheck
> & {
  settings?: StartupSettings
  database?: StartupCheck
  databaseDetails?: Record<(typeof databaseStartupSteps)[number], StartupCheck>
}

export type StartupFeed =
  | { connection: "connected"; startup: StartupSnapshot }
  | {
      connection: "disconnected"
      startup?: undefined
      settings?: StartupSettings
    }
  | { connection: "unavailable"; startup?: undefined }

export function disconnectStartupFeed(
  feed?: StartupFeed
): StartupFeed | undefined {
  if (!feed || feed.connection === "unavailable") return
  return {
    connection: "disconnected",
    // Keep only the display setting so an open database card can show unknown
    // results without disappearing. Never retain checks from a lost connection.
    settings:
      feed.connection === "connected" ? feed.startup.settings : feed.settings,
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === "object" && !Array.isArray(value))
    return value as Record<string, unknown>
}

function parseCheck(value: unknown): StartupCheck | undefined {
  const check = asRecord(value)
  const status = startupStatuses.find((status) => status === check?.status)
  if (!status) return
  return {
    status,
    reason: typeof check?.reason === "string" ? check.reason : undefined,
  }
}

function parseSettings(value: unknown): StartupSettings | undefined {
  const settings = asRecord(value)
  if (!settings) return
  const {
    logMode,
    captureNonLiveMatches,
    captureNonFirstTeams,
    captureDetailedMatches,
    enableSqliteDatabase,
  } = settings
  if (
    (logMode === "release" || logMode === "debug") &&
    typeof captureNonLiveMatches === "boolean" &&
    typeof captureNonFirstTeams === "boolean" &&
    typeof captureDetailedMatches === "boolean" &&
    typeof enableSqliteDatabase === "boolean"
  ) {
    return {
      logMode,
      captureNonLiveMatches,
      captureNonFirstTeams,
      captureDetailedMatches,
      enableSqliteDatabase,
    }
  }
}

export function parseStartupSnapshot(
  value: unknown
): StartupSnapshot | undefined {
  const snapshot = asRecord(value)
  if (!snapshot) return
  const configuration = parseCheck(snapshot.configuration)
  const hook = parseCheck(snapshot.hook)
  const stages = parseCheck(snapshot.stages)
  const portraits = parseCheck(snapshot.portraits)
  const database = parseCheck(snapshot.database)
  if (snapshot.database !== undefined && !database) return
  const details = asRecord(snapshot.databaseDetails)
  let databaseDetails: StartupSnapshot["databaseDetails"]
  if (details) {
    const checks = databaseStartupSteps.map(
      (step) => [step, parseCheck(details[step])] as const
    )
    if (checks.every(([, check]) => check))
      databaseDetails = Object.fromEntries(checks) as NonNullable<
        StartupSnapshot["databaseDetails"]
      >
  }
  if (configuration && hook && stages && portraits)
    return {
      configuration,
      hook,
      stages,
      portraits,
      database,
      databaseDetails,
      settings: parseSettings(snapshot.settings),
    }
}

export function getStartupDiagnosis(
  liveEnabled: boolean,
  feed?: StartupFeed
): string {
  if (!liveEnabled) return "liveDisabled"
  if (!feed) return "notConnected"
  if (feed.connection === "unavailable") return "updatePlugin"
  if (feed.connection === "disconnected") return "disconnected"
  const { startup } = feed

  if (startup.hook.status === "failed")
    return startup.hook.reason ?? "hookInstallFailed"
  if (startup.hook.status === "pending")
    return startup.hook.reason === "waitingForGame"
      ? "waitingForGame"
      : "checkingHook"
  if (startup.stages.status === "failed") return "stageUnavailable"
  if (startup.portraits.status === "failed") return "portraitApiUnavailable"
  if (startup.configuration.status === "warning") return "logModeFallback"
  if (startup.configuration.status === "failed") return "configurationFailed"
  if (startup.database?.status === "failed") return "databaseFailed"
  if (startup.database?.status === "pending")
    return startup.database.reason === "requiresHook"
      ? "databaseWaiting"
      : "databaseProcessing"
  if (startupChecks.some((step) => startup[step]?.status === "pending"))
    return "waitingForGraphics"
  if (startup.database?.reason === "databaseDisabled") return "databaseDisabled"
  return "ready"
}
