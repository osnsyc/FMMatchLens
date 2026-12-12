import { createContext, useEffect, useMemo, useSyncExternalStore } from "react"
import type { Capabilities } from "./v1.types"
import { discover, V1Client, V1Error } from "./v1Client"

type Mode = "legacy" | "checking" | "absent" | "ready" | "error"
type State = {
  mode: Mode
  client?: V1Client
  error?: number
  analysis: boolean
}
function read(key: string) {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
function store(key: string, value: string | null) {
  try {
    const storage = localStorage
    if (value) storage.setItem(key, value)
    else storage.removeItem(key)
  } catch {
    /* Storage can be disabled on file origins. */
  }
}

class Connection {
  readonly base: string
  readonly key: string
  private controller?: AbortController
  private listeners = new Set<() => void>()
  private caps?: Capabilities
  private state: State
  constructor(base: string) {
    this.base = base
    this.key = `fmmatchlens.v1:${base}`
    this.state = {
      mode: read(this.key) ? "checking" : "legacy",
      analysis: read(this.key + ":profile") !== "full",
    }
  }
  get = () => this.state
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  private update(data: Partial<State>) {
    this.state = { ...this.state, error: undefined, ...data }
    this.listeners.forEach((fn) => fn())
  }
  start = () => {
    if (this.state.mode === "checking") void this.enable()
    return () => this.controller?.abort()
  }
  legacy = () => {
    this.controller?.abort()
    store(this.key, null)
    this.update({ mode: "legacy", client: undefined })
  }
  enable = async () => {
    this.controller?.abort()
    const controller = (this.controller = new AbortController())
    this.update({ mode: "checking", client: undefined })
    store(this.key, "1")
    const timeout = setTimeout(() => controller.abort("timeout"), 8000)
    try {
      const caps = await discover(this.base, controller.signal)
      if (controller.signal.aborted) return
      this.caps = caps
      this.ready()
    } catch (e) {
      if (controller.signal.aborted && controller.signal.reason !== "timeout")
        return
      const error = e instanceof V1Error ? e.status : -1
      this.update({
        mode: error === 404 ? "absent" : "error",
        error,
      })
    } finally {
      clearTimeout(timeout)
    }
  }
  private ready() {
    const client = new V1Client(this.base, this.caps!, this.state.analysis)
    this.update({ mode: "ready", client })
  }
  toggle = () => {
    const analysis = !this.state.analysis
    store(this.key + ":profile", analysis ? "analysis" : "full")
    this.update({ analysis })
    if (this.state.client)
      this.update({ client: this.state.client.withAnalysis(analysis) })
  }
}

export function useConnection(base: string, enabled: boolean) {
  const connection = useMemo(() => new Connection(base), [base])
  const state = useSyncExternalStore(connection.subscribe, connection.get)
  useEffect(() => {
    if (enabled) return connection.start()
  }, [connection, enabled])
  const legacy = state.mode === "legacy" || state.mode === "absent"
  return useMemo(
    () => ({
      ...state,
      connection,
      legacy,
      enabled,
      client: enabled ? state.client : undefined,
    }),
    [state, connection, legacy, enabled]
  )
}
export const ConnectionContext = createContext<ReturnType<
  typeof useConnection
> | null>(null)
