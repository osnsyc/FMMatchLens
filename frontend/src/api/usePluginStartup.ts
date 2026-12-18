import { useEffect, useState } from "react"
import {
  disconnectStartupFeed,
  parseStartupSnapshot,
  type StartupFeed,
} from "@/api/pluginStartup"
import { readStartup } from "@/api/v1Client"

const pollIntervalMs = 2_000
const requestTimeoutMs = 4_000

export function usePluginStartup(enabled: boolean, backendUrl: string) {
  const [latest, setLatest] = useState<{
    backendUrl: string
    feed: StartupFeed
  }>()

  useEffect(() => {
    if (!enabled) return

    let stopped = false
    let request: AbortController | undefined
    let timeout: number | undefined
    let nextPoll: number | undefined

    async function poll() {
      const controller = new AbortController()
      request = controller
      timeout = window.setTimeout(() => controller.abort(), requestTimeoutMs)

      try {
        const startup = parseStartupSnapshot(
          await readStartup(backendUrl, controller.signal)
        )

        if (!stopped) {
          setLatest({
            backendUrl,
            feed: startup
              ? { connection: "connected", startup }
              : { connection: "unavailable" },
          })
        }
      } catch {
        if (!stopped) {
          setLatest((current) => {
            if (current?.backendUrl !== backendUrl) return undefined
            const feed = disconnectStartupFeed(current.feed)
            if (!feed) return undefined
            return {
              backendUrl,
              feed,
            }
          })
        }
      } finally {
        window.clearTimeout(timeout)
        request = undefined
        if (!stopped) nextPoll = window.setTimeout(poll, pollIntervalMs)
      }
    }

    void poll()

    return () => {
      stopped = true
      window.clearTimeout(nextPoll)
      window.clearTimeout(timeout)
      request?.abort()
      setLatest((current) =>
        current?.backendUrl === backendUrl ? undefined : current
      )
    }
  }, [backendUrl, enabled])

  return enabled && latest?.backendUrl === backendUrl ? latest.feed : undefined
}
