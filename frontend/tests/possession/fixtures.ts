import type { RealtimeMomentumEvent } from "@/api/realtimeMatch"
import type { PossessionInput, Shot } from "@/api/possession/possessionTypes"
import clips from "./clips.json"

export function event(
  sequenceIndex: number,
  eventType: number,
  playerId = sequenceIndex + 1,
  team: "home" | "away" = "home",
  flags = 0,
  tick = sequenceIndex
): RealtimeMomentumEvent {
  return {
    sequenceIndex,
    eventIndex: sequenceIndex + 90,
    tick,
    playerId,
    team,
    eventType,
    flags,
    playerSlot: 1,
    receiverPlayerSlot: 0,
    receiverPlayerId: 0,
    completionTick: tick,
    lateralPosition: 1,
    longitudinalPosition: 1,
  }
}

export function input(
  events: RealtimeMomentumEvent[],
  values: Record<number, number> = {}
): PossessionInput {
  const nativeEvents = new Map(
    events.map((event) => [event.sequenceIndex, { event, revision: 0 }])
  )
  const xgShots = new Map<number, Shot>()
  for (const [key, xg] of Object.entries(values)) {
    const { team, eventType } = nativeEvents.get(+key)!.event
    xgShots.set(+key, {
      team,
      nativeEventType: eventType,
      xg,
      confidence: "exact",
    })
  }
  return {
    matchId: "m",
    nativeEvents,
    xgShots,
    periods: [{ tick: 0, period: 1, mode: "playing" }],
  }
}

export function clip(name: keyof typeof clips, cursor = Infinity) {
  const { events, shots } = clips[name]
  const rows = events.filter((row) => +row[0] <= cursor)
  return input(
    rows.map(([, tick, seq, , side, id, type, flags, receiver, end]) => ({
      ...event(+seq, +type, +id, side === "H" ? "home" : "away", +flags, +tick),
      receiverPlayerId: +receiver,
      completionTick: +end,
    })),
    Object.fromEntries(
      shots.filter((row) => +row[0] <= cursor).map(([, seq, xg]) => [seq, +xg])
    )
  )
}
