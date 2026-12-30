import { nativeMomentumEventAnnotations, THROW_IN_FLAG } from "@/api/momentumEventSemantics"
import type { RealtimeMomentumEvent } from "@/api/realtimeMatch"
import type { PeriodBoundary, PossessionInput, Shot } from "./possessionTypes"

export function comparePossessionEvents(a: RealtimeMomentumEvent, b: RealtimeMomentumEvent) {
  return a.tick - b.tick || a.sequenceIndex - b.sequenceIndex
}

export function sortedEvents(nativeEvents: PossessionInput["nativeEvents"]) {
  return Array.from(nativeEvents.values(), (state) => state.event).sort(comparePossessionEvents)
}

export function controlEvidence(type: number) {
  // Touch and defensive interference never prove control, even for the opponent.
  switch (type) {
    case 54:
    case 25:
    case 27:
    case 29:
    case 38:
    case 39:
    case 22:
    case 35:
    case 36:
    case 53:
      return "context"
    case 31:
    case 26:
    case 45:
    case 28:
    case 24:
      return "candidate"
    case 18:
    case 19:
    case 20:
    case 21:
      return "foul"
    case 23:
      return "offside"
    case 49:
      return "ownGoal"
    case 52:
    case 37:
    case 34:
      return "control"
    default:
      return type >= 1 && type <= 17 ? "control" : "unknown"
  }
}

// Only called for confirmed control. A penalty annotation overrides free kick flags.
export function restartPhase(
  event: RealtimeMomentumEvent,
  shot?: Pick<Shot, "annotations">
) {
  const labels = nativeMomentumEventAnnotations(event)
  if (shot?.annotations?.includes("penaltyKick")) return "penalty"
  // FM records the throw as a pass, including unsuccessful throws.
  if (event.eventType >= 6 && event.eventType <= 11 && (event.flags & THROW_IN_FLAG) !== 0)
    return "throwIn"
  if (labels.includes("corner")) return "corner"
  if (
    labels.includes("attackingFreeKick") ||
    labels.includes("defensiveFreeKick") ||
    shot?.annotations?.includes("attackingFreeKick") ||
    shot?.annotations?.includes("defensiveFreeKick")
  )
    return "freeKick"
}

// Raw matchPeriod 0–5 are stopped phases, 6–9 are playing halves.
// Null is a failed read: keep the last reliable mode until the next observation.
export function periodMode(
  raw: number | null | undefined,
  previous?: PeriodBoundary["mode"]
) {
  if (raw === undefined || (raw != null && raw >= 6 && raw <= 9))
    return "playing"
  if (raw === 4) return "shootout"
  if (raw === 5) return "ended"
  if (raw != null && raw >= 0 && raw <= 3) return "break"
  return previous ?? "playing"
}
