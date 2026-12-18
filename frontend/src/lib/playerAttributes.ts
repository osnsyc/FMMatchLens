import type { AppSettings } from "@/lib/appSettings"
import type { MatchPlayer } from "@/types/match"

export type AttributeBounds = {
  min: number | null
  max: number | null
}

export function displayAttributeValue(rawValue: number) {
  if (!Number.isFinite(rawValue) || rawValue <= 0) return 0
  return Math.min(20, Math.max(1, Math.round(rawValue / 5)))
}

export function findAttributeValue(attributes: MatchPlayer["attributes"], name: string) {
  return attributes?.technical[name] ?? attributes?.mental[name] ?? attributes?.physical[name] ?? attributes?.goalkeeping[name] ?? 0
}

export function visiblePlayerAttribute(
  player: MatchPlayer,
  name: string,
  visibility: AppSettings["dataCompleteness"],
): AttributeBounds | undefined {
  if (visibility === "all") {
    const value = displayAttributeValue(findAttributeValue(player.attributes, name))
    return value > 0 ? { min: value, max: value } : undefined
  }

  const key = name === "Off The Ball" ? "Movement"
    : name === "Punching" ? "TendencyToPunch"
    : name.replaceAll(" ", "")
  const range = player.attributeRanges?.[key]
  const min = range?.min ?? null
  const max = range?.max ?? null
  return min != null || max != null ? { min, max } : undefined
}

export function formatAttributeBounds(bounds?: AttributeBounds) {
  if (!bounds || (bounds.min == null && bounds.max == null)) return "-"
  if (bounds.min === bounds.max && bounds.min != null) return String(bounds.min)
  return `${bounds.min ?? "?"}–${bounds.max ?? "?"}`
}

export function attributeDifference(left?: AttributeBounds, right?: AttributeBounds) {
  if (left?.min == null || left.max == null || right?.min == null || right.max == null)
    return undefined

  const min = left.min - right.max
  const max = left.max - right.min
  return {
    left: { certain: Math.max(0, min), possible: Math.max(0, max) },
    right: { certain: Math.max(0, -max), possible: Math.max(0, -min) },
  }
}

export function scoutingBounds(bounds?: AttributeBounds) {
  return { min: bounds?.min ?? 0, max: bounds?.max ?? 20 }
}
