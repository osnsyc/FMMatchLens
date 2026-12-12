import { useContext, useEffect, useState } from "react"
import type { V1Client } from "./v1Client"
import { ConnectionContext } from "./useConnection"

const caches = new WeakMap<V1Client, Map<string, Promise<Blob>>>()
let active = 0
const queue: (() => void)[] = []
async function download(client: V1Client, path: string) {
  if (active >= 4) await new Promise<void>((resolve) => queue.push(resolve))
  active++
  try {
    const response = await client.request(path)
    if (!response.headers.get("Content-Type")?.startsWith("image/"))
      throw new Error("Invalid image")
    return await response.blob()
  } finally {
    active--
    queue.shift()?.()
  }
}

// Route dashboard asset URLs through the selected v1 backend.
export function apiImage(client: V1Client | undefined, src?: string) {
  if (!client || !src?.startsWith(client.base + "/api/assets/")) return
  const path = src.slice(client.base.length + 5)
  if (
    !/^assets\/(?:(?:comp|club)\/\d+\/logo|person\/\d+\/portrait)$/.test(path)
  )
    return
  let cache = caches.get(client)
  if (!cache) {
    cache = new Map()
    caches.set(client, cache)
  }
  let pending = cache.get(path)
  if (!pending) {
    if (cache.size >= 128) cache.delete(cache.keys().next().value!)
    pending = download(client, path)
    cache.set(path, pending)
    void pending.catch(() => cache.delete(path))
  }
  return pending
}

export function useAsset(src?: string) {
  const state = useContext(ConnectionContext)
  const client = state?.client
  const local =
    src && state && src.startsWith(state.connection.base + "/api/assets/")
  const guarded = local && !state.legacy
  const [value, setValue] = useState<{
    client: V1Client
    src: string
    url: string
  }>()
  useEffect(() => {
    if (!client || !src || !guarded) return
    let cancelled = false,
      url: string | undefined
    void apiImage(client, src)
      ?.then((blob) => {
        if (cancelled) return
        url = URL.createObjectURL(blob)
        setValue({ client, src, url })
      })
      .catch(() => {})
    return () => {
      cancelled = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [client, guarded, src])
  if (!guarded) return src
  return value && value.src === src && value.client === client
    ? value.url
    : undefined
}
