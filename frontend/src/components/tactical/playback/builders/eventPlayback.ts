import type { RealtimeFrame } from "@/api/realtimeMatch"
import {
  buildPlaybackFrames,
  needsDisplayRotation,
} from "@/components/tactical/playback/core/frameProjector"
import {
  eventPlaybackRange,
  frameIndexesForTickRange,
} from "@/components/tactical/playback/core/playbackRange"
import type { TacticalPlayback } from "@/components/tactical/playback/core/types"
import type { MatchPlayer, TacticalEventPoint } from "@/types/match"

const EVENT_PLAYBACK_PADDING_TICKS = 4

export function singleEventPlaybackTickRange(event: TacticalEventPoint) {
  return eventPlaybackRange(
    event,
    EVENT_PLAYBACK_PADDING_TICKS,
    EVENT_PLAYBACK_PADDING_TICKS
  )
}

export function buildEventPlayback(
  event: TacticalEventPoint,
  frames: readonly RealtimeFrame[],
  players: ReadonlyMap<number, MatchPlayer>
): TacticalPlayback | null {
  const range = singleEventPlaybackTickRange(event)
  const indexes = frameIndexesForTickRange(frames, range)
  if (!indexes) return null
  const playbackFrames = buildPlaybackFrames(
    frames,
    indexes.start,
    indexes.end,
    players,
    needsDisplayRotation(event)
  )
  if (playbackFrames.length < 2) return null
  return {
    id: event.id,
    team: event.team,
    range,
    frames: playbackFrames,
    trail: { target: "ball" },
    overlays: [],
  }
}
