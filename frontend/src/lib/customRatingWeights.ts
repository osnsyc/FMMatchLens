import { useSyncExternalStore } from "react"
import bundledProfile from "../../public/player_ratings_data.custom.json?raw"
import vanilla from "./player_ratings_data.json"
import { ratingWeightConfiguration, type RatingWeightConfiguration } from "./ratingCalculator"
import { readPreference, writePreference } from "./preferences"

type CustomRatingProfile = {
  version: string
  coefficients: string[]
  roleRows: Record<string, number>
  rows: number[][]
}

export function parseCustomRatingWeights(text: string): RatingWeightConfiguration {
  const profile = JSON.parse(text.trimStart()) as Partial<CustomRatingProfile> | null
  if (profile?.version !== vanilla.version) {
    throw new Error(`Expected rating profile ${vanilla.version}`)
  }

  const expectedRoles = Object.entries(vanilla.roleRows)
  const { roleRows, rows, coefficients } = profile
  if (!roleRows || Object.keys(roleRows).length !== expectedRoles.length
    || !expectedRoles.every(([mask, index]) => roleRows[mask] === index)) {
    throw new Error("Rating profile role mapping differs from Game Rules")
  }
  if (!Array.isArray(coefficients) || coefficients.length !== vanilla.coefficients.length
    || !coefficients.every((name, index) => name === vanilla.coefficients[index])
    || !Array.isArray(rows) || rows.length !== vanilla.rows.length
    || !rows.every((row) => Array.isArray(row) && row.length === coefficients.length
      && row.every((weight) => Number.isInteger(weight) && weight >= -32_768 && weight <= 32_767))) {
    throw new Error("Rating profile coefficient layout differs from Game Rules")
  }
  return ratingWeightConfiguration(rows)
}

const overrideKey = "ratings.custom"
let configuration: RatingWeightConfiguration | undefined
const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function snapshot() {
  return configuration
}

function applyCustomWeights(text: string) {
  configuration = parseCustomRatingWeights(text)
  listeners.forEach((listener) => listener())
}

export function useCustomRatingWeights() {
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}

export async function loadCustomRatingWeights() {
  try {
    if (location.protocol === "file:") {
      const imported = readPreference<string | undefined>(overrideKey, undefined,
        (value) => typeof value === "string" ? value : undefined)
      if (imported) {
        try {
          applyCustomWeights(imported)
          return
        } catch {
          // An imported profile from an older game build may no longer fit.
        }
      }
      applyCustomWeights(bundledProfile)
      return
    }
    const response = await fetch(`${import.meta.env.BASE_URL}player_ratings_data.custom.json`, { cache: "no-cache" })
    if (response.ok) applyCustomWeights(await response.text())
  } catch {
    // The panel can still use the Game Rules profile when the custom profile is unavailable.
  }
}

export async function importCustomRatingWeights(file: File) {
  const text = await file.text()
  applyCustomWeights(text)
  writePreference(overrideKey, text)
}
