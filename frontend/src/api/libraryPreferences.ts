import type { ArchiveItem, PreferenceChange } from "./v1.types"

export type LocalPreferences = {
  favorites: Record<string, boolean>
  viewed: Record<string, number>
}

/** Keep old browser keys intact. A previously copied favorite never overrides a later explicit removal. */
export function mergePreferences(
  row: Pick<
    ArchiveItem,
    "id" | "legacyRef" | "databaseRef" | "lastViewedAt" | "favorite"
  >,
  saved: LocalPreferences,
  copied: ReadonlySet<string>
) {
  const keys = [row.id, row.databaseRef, row.legacyRef].filter(
    (k): k is string => !!k
  )
  const viewed = Math.max(
    Number(row.lastViewedAt),
    ...keys.map((k) => saved.viewed[k] || 0)
  )
  const local = keys
    .map((k) => saved.favorites[k])
    .find((v) => typeof v === "boolean")
  const patch: PreferenceChange = { id: row.id }
  if (row.databaseRef && !copied.has(row.id)) {
    if (local && !row.favorite) patch.favorite = true
    if (viewed > Number(row.lastViewedAt)) patch.viewed = String(viewed)
  }
  return {
    favorite: row.databaseRef
      ? row.favorite || !!patch.favorite
      : (local ?? false),
    lastViewedAt: viewed || undefined,
    change: patch.favorite || patch.viewed ? patch : undefined,
  }
}
