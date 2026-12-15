import { createContext, useEffect, useMemo, useSyncExternalStore } from "react"
import { discover, V1Client, V1Error } from "./v1Client"

class Connection {
  readonly base: string
  private listeners = new Set<() => void>()
  private client?: V1Client

  constructor(base: string) {
    this.base = base
  }

  get = () => this.client
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  private update(client: V1Client | undefined) {
    if (this.client === client) return
    this.client = client
    this.listeners.forEach((fn) => fn())
  }
  start = () => {
    let stopped = false
    let controller: AbortController | undefined
    let timeout: ReturnType<typeof setTimeout> | undefined
    let retry: ReturnType<typeof setTimeout> | undefined
    let delay = 2000

    const probe = async () => {
      const attempt = (controller = new AbortController())
      timeout = setTimeout(() => attempt.abort(), 8000)
      try {
        const caps = await discover(this.base, attempt.signal)
        attempt.signal.throwIfAborted()
        if (!stopped) this.update(new V1Client(this.base, caps, true))
      } catch (error) {
        if (!stopped && !(error instanceof V1Error && error.status === 0)) {
          retry = setTimeout(probe, delay)
          delay = Math.min(delay * 2, 30000)
        }
      } finally {
        clearTimeout(timeout)
      }
    }

    this.update(undefined)
    void probe()
    return () => {
      stopped = true
      clearTimeout(retry)
      clearTimeout(timeout)
      controller?.abort()
    }
  }
}

export function useConnection(base: string, enabled: boolean) {
  const connection = useMemo(() => new Connection(base), [base])
  const client = useSyncExternalStore(connection.subscribe, connection.get)
  useEffect(() => {
    if (enabled) return connection.start()
  }, [connection, enabled])
  return useMemo(
    () => ({
      base,
      client: enabled ? client : undefined,
    }),
    [base, client, enabled]
  )
}
export const ConnectionContext = createContext<ReturnType<
  typeof useConnection
> | null>(null)
