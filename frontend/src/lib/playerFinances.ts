import type { AppSettings } from "@/lib/appSettings"
import type { MatchPlayer } from "@/types/match"

export function visiblePlayerFinances(
  player: Pick<MatchPlayer, "profile" | "transferValueText" | "weeklyWageText">,
  visibility: AppSettings["dataCompleteness"],
  language: string,
): { transferValue?: string; wage?: string } {
  if (visibility === "game") {
    return { transferValue: player.transferValueText, wage: player.weeklyWageText }
  }

  const pounds = new Intl.NumberFormat(language, { style: "currency", currency: "GBP", maximumFractionDigits: 0 })
  const format = (amount?: number) => amount != null && Number.isFinite(amount) && amount >= 0
    ? pounds.format(amount)
    : undefined
  return {
    transferValue: formatTransferValue(player.profile?.guideValueGbp, pounds),
    wage: format(player.profile?.weeklyWage),
  }
}

function formatTransferValue(amount: number | undefined, pounds: Intl.NumberFormat): string | undefined {
  if (amount == null || !Number.isFinite(amount) || amount < 0) return undefined
  if (amount < 1_000) return pounds.format(amount)

  const millions = amount >= 999_950
  const compactPounds = new Intl.NumberFormat(pounds.resolvedOptions().locale, {
    style: "currency",
    currency: "GBP",
    maximumFractionDigits: 1,
    minimumFractionDigits: 0,
  })
  return compactPounds.format(amount / (millions ? 1_000_000 : 1_000)) + (millions ? "M" : "K")
}
