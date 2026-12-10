const latestReleaseUrl =
  "https://api.github.com/repos/osnsyc/FMMatchLens/releases/latest"

export function isNewerVersion(latest: string, current: string): boolean {
  const parse = (version: string) => {
    const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(version)
    if (!match) return null
    const parts = match.slice(1).map(Number)
    return parts.every(Number.isSafeInteger) ? parts : null
  }
  const next = parse(latest)
  const previous = parse(current)
  if (!next || !previous) return false
  for (let index = 0; index < 3; index++) {
    if (next[index] !== previous[index]) return next[index] > previous[index]
  }
  return false
}

let startupCheck: Promise<boolean> | undefined

/** Share one request for the page lifetime, including StrictMode remounts. */
export function checkForUpdate(): Promise<boolean> {
  return startupCheck ??= fetch(latestReleaseUrl, {
    headers: { Accept: "application/vnd.github+json" },
    signal: AbortSignal.timeout(10_000),
  })
    .then(async (response) => {
      if (!response.ok) return false
      const release: unknown = await response.json()
      return (
        typeof release === "object" &&
        release !== null &&
        "tag_name" in release &&
        typeof release.tag_name === "string" &&
        isNewerVersion(release.tag_name, __APP_VERSION__)
      )
    })
    .catch(() => false)
}
