import type { MatchPlayer, MatchSnapshot, TeamStats } from "@/types/match"

export function sameTeamStats(left: TeamStats, right: TeamStats) {
  if (left === right) return true
  const keys = Object.keys(left) as Array<keyof TeamStats>
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => Object.is(left[key], right[key]))
  )
}

/** Player fields used by event labels and tactical marker annotations. */
export function samePlayerLabels(
  left: readonly MatchPlayer[],
  right: readonly MatchPlayer[]
) {
  return (
    left === right ||
    (left.length === right.length &&
      left.every((player, index) => {
        const candidate = right[index]
        return (
          player.id === candidate?.id &&
          player.uid === candidate.uid &&
          player.name === candidate.name &&
          player.shirtName === candidate.shirtName &&
          player.team === candidate.team &&
          player.shirtNumber === candidate.shirtNumber
        )
      }))
  )
}

/** Map labels, playing time, dismissals and goalkeeper selection. */
export function sameMapRoster(a: MatchSnapshot, b: MatchSnapshot) {
  return (
    a.isFullTime === b.isFullTime &&
    a.events === b.events &&
    a.home.stats.redCards === b.home.stats.redCards &&
    a.away.stats.redCards === b.away.stats.redCards &&
    (!a.isFullTime ||
      (a.clock.elapsedTick === b.clock.elapsedTick &&
        a.clock.minute === b.clock.minute)) &&
    samePlayerLabels(a.players, b.players) &&
    a.players.every((player, i) => {
      const next = b.players[i]
      return (
        player.isStarter === next.isStarter &&
        player.isOnPitch === next.isOnPitch &&
        player.inPossession === next.inPossession &&
        player.outOfPossession === next.outOfPossession &&
        player.position === next.position &&
        player.positionFamiliarities?.GK === next.positionFamiliarities?.GK &&
        player.stats?.redCards === next.stats?.redCards &&
        player.status?.sentOffMinute === next.status?.sentOffMinute &&
        player.status?.subbedOnMinute === next.status?.subbedOnMinute &&
        player.status?.subbedOffMinute === next.status?.subbedOffMinute &&
        player.status?.subbedOnTick === next.status?.subbedOnTick &&
        player.status?.leftPitchTick === next.status?.leftPitchTick
      )
    })
  )
}

/** Player fields that can change the formation layout or its labels. */
export function sameFormationPlayers(
  left: readonly MatchPlayer[],
  right: readonly MatchPlayer[]
) {
  return (
    left === right ||
    (left.length === right.length &&
      left.every((player, index) => {
        const candidate = right[index]
        return (
          player.id === candidate?.id &&
          player.name === candidate.name &&
          player.team === candidate.team &&
          player.shirtNumber === candidate.shirtNumber &&
          player.isOnPitch === candidate.isOnPitch &&
          player.status?.subbedOnMinute === candidate.status?.subbedOnMinute &&
          player.status?.subbedOffMinute ===
            candidate.status?.subbedOffMinute &&
          player.inPossession === candidate.inPossession &&
          player.outOfPossession === candidate.outOfPossession
        )
      }))
  )
}

/** All squad-facing player fields, intentionally excluding live coordinates. */
export function sameSquadPlayers(
  left: readonly MatchPlayer[],
  right: readonly MatchPlayer[]
) {
  return (
    left === right ||
    (left.length === right.length &&
      left.every((player, index) => {
        const candidate = right[index]
        return candidate != null && sameSquadPlayer(player, candidate)
      }))
  )
}

function sameSquadPlayer(left: MatchPlayer, right: MatchPlayer) {
  return (
    left.id === right.id &&
    left.uid === right.uid &&
    left.name === right.name &&
    left.fullName === right.fullName &&
    left.portraitPath === right.portraitPath &&
    left.portraitUrl === right.portraitUrl &&
    left.team === right.team &&
    left.shirtNumber === right.shirtNumber &&
    left.squadNumber === right.squadNumber &&
    left.shirtName === right.shirtName &&
    left.position === right.position &&
    left.positionFamiliarities === right.positionFamiliarities &&
    left.inPossession === right.inPossession &&
    left.outOfPossession === right.outOfPossession &&
    left.rating === right.rating &&
    left.ratingContribution === right.ratingContribution &&
    left.resolveRatingContribution === right.resolveRatingContribution &&
    left.age === right.age &&
    left.isStarter === right.isStarter &&
    left.isOnPitch === right.isOnPitch &&
    left.profile === right.profile &&
    left.attributes === right.attributes &&
    left.attributeRanges === right.attributeRanges &&
    left.transferValueText === right.transferValueText &&
    left.weeklyWageText === right.weeklyWageText &&
    sameOptionalRecord(left.status, right.status) &&
    sameOptionalRecord(left.stats, right.stats)
  )
}

function sameOptionalRecord(
  left: object | undefined,
  right: object | undefined
) {
  if (left === right) return true
  if (!left || !right) return false
  const leftRecord = left as Record<string, unknown>
  const rightRecord = right as Record<string, unknown>
  const keys = Object.keys(leftRecord)
  return (
    keys.length === Object.keys(rightRecord).length &&
    keys.every((key) => Object.is(leftRecord[key], rightRecord[key]))
  )
}
