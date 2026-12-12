import { parseLocalArchive } from "@/api/localArchive"
import type { V1Client } from "./v1Client"
import type { ArchiveSummary } from "@/api/archiveTypes"

export async function fetchServerArchive(
  apiBase: string,
  reference: string,
  signal: AbortSignal,
  api?: V1Client
) {
  const response = api
    ? await api.request(`archives/${encodeURIComponent(reference)}/file`, {
        signal,
      })
    : await fetch(
        `${apiBase}/api/archives/${encodeURIComponent(reference)}/file`,
        {
          signal,
        }
      )
  if (!response.ok)
    throw new Error(`Archive download failed: HTTP ${response.status}`)
  const buffer = await response.arrayBuffer()
  signal.throwIfAborted()
  const encodedName = response.headers.get("X-Archive-File-Name")
  const fileName = encodedName
    ? decodeURIComponent(encodedName)
    : `${reference}.fmlens`
  const parsed = await parseLocalArchive(buffer, fileName)
  signal.throwIfAborted()
  const metadata = parsed.metadata
  const summary: ArchiveSummary = {
    ...parsed.archive,
    // Library references identify a file; the binary contains the original match ID.
    matchId: reference,
    homeName: metadata?.home.name,
    awayName: metadata?.away.name,
    homeClubUid: metadata?.home.clubUid ?? metadata?.home.uid,
    awayClubUid: metadata?.away.clubUid ?? metadata?.away.uid,
    homeManagerIsHumanControlled: metadata?.home.manager?.isHumanControlled,
    awayManagerIsHumanControlled: metadata?.away.manager?.isHumanControlled,
    competitionUid: metadata?.competition?.uid,
    competitionName: metadata?.competition?.name,
    competitionLogoPath: metadata?.competition?.logoPath,
    competitionPrimaryColour: metadata?.competition?.primaryColour,
    competitionSecondaryColour: metadata?.competition?.secondaryColour,
    competitionTertiaryColour: metadata?.competition?.tertiaryColour,
    stageName: metadata?.stageName,
    roundName: metadata?.roundName,
    legName: metadata?.legName,
  }
  const homeControlled = metadata?.home.manager?.isHumanControlled === true
  const awayControlled = metadata?.away.manager?.isHumanControlled === true
  if (homeControlled !== awayControlled) {
    const goalDifference =
      (summary.homeGoals - summary.awayGoals) * (homeControlled ? 1 : -1)
    summary.playerResult =
      goalDifference === 0 ? "draw" : goalDifference > 0 ? "win" : "loss"
  }
  return { parsed, summary }
}
