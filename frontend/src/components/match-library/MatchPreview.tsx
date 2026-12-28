import { useEffect, useRef } from "react"
import { useTranslation } from "react-i18next"
const formatSize = (n: number) =>
  n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${(n / 1e6).toFixed(1)} MB`

import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar"
import { Logo } from "./presentation"
import type { MatchArchive } from "./types"
import { HugeiconsIcon } from "@hugeicons/react"
import { UserIcon } from "@hugeicons/core-free-icons"
import { ratingFillClass } from "@/lib/ratingPresentation"

function TeamName({ name }: { name: string }) {
  const viewportRef = useRef<HTMLSpanElement>(null)
  const textRef = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    const viewport = viewportRef.current
    const text = textRef.current
    if (!viewport || !text) return
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)")
    let animation: Animation | undefined
    const measure = () => {
      animation?.cancel()
      const overflow = Math.max(0, text.scrollWidth - viewport.clientWidth)
      viewport.style.textAlign = overflow ? "left" : "center"
      viewport.style.overflowX = reducedMotion.matches ? "auto" : "hidden"
      if (!overflow || reducedMotion.matches) return
      const travel = Math.max(1500, overflow / 25 * 1000)
      const duration = 2 * travel + 2000
      const pause = 1000 / duration
      animation = text.animate([
        { transform: "translateX(0)", offset: 0 },
        { transform: "translateX(0)", offset: pause },
        { transform: `translateX(-${overflow}px)`, offset: 0.5 },
        { transform: `translateX(-${overflow}px)`, offset: 0.5 + pause },
        { transform: "translateX(0)", offset: 1 },
      ], { duration, iterations: Infinity, easing: "linear" })
    }
    const observer = new ResizeObserver(measure)
    observer.observe(viewport)
    observer.observe(text)
    reducedMotion.addEventListener("change", measure)
    measure()
    return () => {
      observer.disconnect()
      reducedMotion.removeEventListener("change", measure)
      animation?.cancel()
    }
  }, [name])

  return (
    <span ref={viewportRef} className="block w-full overflow-hidden text-xs leading-4 font-medium whitespace-nowrap">
      <span ref={textRef} className="inline-block">{name}</span>
    </span>
  )
}

type Metric = {
  label: string
  home?: number
  away?: number
  format?: "decimal" | "percent"
}
const display = (n: number | undefined, format?: Metric["format"]) =>
  n === undefined
    ? "—"
    : format === "decimal"
      ? n.toFixed(2)
      : format === "percent"
        ? `${n}%`
        : n.toLocaleString()

function MetricRow({ label, home, away, format }: Metric) {
  const available = home !== undefined && away !== undefined
  const share = available && home + away > 0 ? (home / (home + away)) * 100 : 50
  return (
    <div className="space-y-1">
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-1 text-xs">
        <span className="font-mono tabular-nums">{display(home, format)}</span>
        <span className="text-center text-[11px] text-muted-foreground">
          {label}
        </span>
        <span className="text-right font-mono tabular-nums">
          {display(away, format)}
        </span>
      </div>
      {available && (
        <div
          className="flex h-1 gap-0.5 overflow-hidden rounded-[var(--radius-control)]"
          aria-hidden="true"
        >
          <div
            style={{
              flexBasis: `${share}%`,
              background: "var(--viz-home-fallback)",
            }}
          />
          <div
            className="flex-1"
            style={{ background: "var(--viz-away-fallback)" }}
          />
        </div>
      )}
    </div>
  )
}

function MatchStatistics({ match }: { match: MatchArchive }) {
  const { t } = useTranslation()
  const h = match.homePreviewStats,
    a = match.awayPreviewStats
  const metrics: Metric[] = [
    {
      label: t("matchLibrary.possession"),
      home: match.homePossession,
      away:
        match.homePossession === undefined
          ? undefined
          : 100 - match.homePossession,
      format: "percent",
    },
    {
      label: t("matchLibrary.expectedGoalsXg"),
      home: match.homeXg,
      away: match.awayXg,
      format: "decimal",
    },
    {
      label: t("matchLibrary.shots"),
      home: match.homeShots,
      away: match.awayShots,
    },
    {
      label: t("matchLibrary.shotsOnTarget"),
      home: h?.shotsOnTarget,
      away: a?.shotsOnTarget,
    },
    {
      label: t("matchLibrary.clearCutChances"),
      home: h?.clearCutChances,
      away: a?.clearCutChances,
    },
    {
      label: t("matchLibrary.passesAttempted"),
      home: h?.passesAttempted,
      away: a?.passesAttempted,
    },
    {
      label: t("matchLibrary.passesCompleted"),
      home: h?.passesCompleted,
      away: a?.passesCompleted,
    },
    {
      label: t("matchLibrary.progressivePasses"),
      home: h?.progressivePasses,
      away: a?.progressivePasses,
    },
    {
      label: t("matchLibrary.finalThirdPasses"),
      home: h?.finalThirdPasses,
      away: a?.finalThirdPasses,
    },
    { label: t("matchLibrary.crosses"), home: h?.crosses, away: a?.crosses },
    {
      label: t("matchLibrary.crossesCompleted"),
      home: h?.crossesCompleted,
      away: a?.crossesCompleted,
    },
    { label: t("matchLibrary.corners"), home: h?.corners, away: a?.corners },
    { label: t("matchLibrary.fouls"), home: h?.fouls, away: a?.fouls },
  ]
  const present = metrics.filter(
    (m) => m.home !== undefined || m.away !== undefined
  )
  return (
    <section className="space-y-2.5 border-t pt-3">
      <h4 className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
        {t("matchLibrary.matchStatistics")}
      </h4>
      {present.length ? (
        present.map((metric) => <MetricRow key={metric.label} {...metric} />)
      ) : (
        <p className="text-xs text-muted-foreground">
          {t("matchLibrary.statisticsUnavailable")}
        </p>
      )}
    </section>
  )
}

function PlayerOfTheMatch({ match }: { match: MatchArchive }) {
  const { t } = useTranslation()
  const p = match.playerOfTheMatch
  const team = p?.side === "home" ? match.homeName : match.awayName
  return (
    <section className="space-y-2 border-t pt-3">
      <h4 className="flex items-center gap-1.5 text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
        {t("matchLibrary.playerOfTheMatch")}
      </h4>
      {!p ? (
        <p className="text-xs text-muted-foreground">
          {t("matchLibrary.playerInformationUnavailable")}
        </p>
      ) : (
        <div className="rounded-[var(--radius-control)] border bg-card p-2.5">
          <div className="flex items-center gap-2.5">
            <Avatar size="lg" photo="compact">
              <AvatarImage src={p.portraitUrl} alt={p.name} />
              <AvatarFallback>
                <HugeiconsIcon icon={UserIcon} className="size-6" />
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-semibold" title={p.name}>
                {p.name}
              </div>
              <div className="mt-1 flex items-center gap-1 text-[10px] text-muted-foreground">
                <span className="truncate">{team}</span>
              </div>
            </div>
            <span
              className={`rounded-[var(--radius-control)] bg-status-positive/10 px-2 py-1 font-mono text-lg font-semibold text-status-positive tabular-nums ${ratingFillClass(p.rating)}`}
              title={t("matchLibrary.matchRating")}
            >
              {p.rating.toFixed(1)}
            </span>
          </div>
        </div>
      )}
    </section>
  )
}

export function MatchPreview({
  match,
  error,
}: {
  match?: MatchArchive
  error?: string
}) {
  const { t } = useTranslation()
  const stage = [match?.stageName, match?.roundName, match?.legName]
    .filter(Boolean)
    .join(" ")
  return (
    <aside className="flex min-h-0 flex-col border-l bg-background min-[761px]:row-span-2 max-[760px]:absolute max-[760px]:inset-y-0 max-[760px]:right-0 max-[760px]:z-20 max-[760px]:w-[min(300px,75vw)] max-[760px]:shadow-xl">
      {error && (
        <p role="alert" className="px-3 py-2 text-xs text-destructive">
          {error}
        </p>
      )}
      {!match ? (
        <div className="flex flex-1 items-center justify-center p-5 text-center text-xs text-muted-foreground">
          {t("matchLibrary.selectAMatchToPreview")}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 [scrollbar-width:thin] [scrollbar-color:var(--border)_transparent] flex-col gap-3 overflow-y-auto p-3">
          <div className="mt-auto flex shrink-0 flex-col gap-3">
            <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1fr)] items-stretch gap-2 pb-1 text-center">
              <div className="flex min-w-0 flex-col items-center justify-between gap-2">
                <Logo name={match.homeName} src={match.homeLogo} size={48} />
                <TeamName name={match.homeName} />
              </div>
              <div className="flex min-w-0 flex-col items-center justify-between gap-1">
                <p className="min-h-4 text-[11px] leading-4 text-muted-foreground break-words">
                  {stage}
                </p>
                <div className="font-mono text-2xl leading-8 font-semibold whitespace-nowrap">
                  {match.homeGoals}–{match.awayGoals}
                </div>
                <div className="text-[10px] leading-4 text-muted-foreground">
                  {match.ended
                    ? t("matchLibrary.fullTime")
                    : t("matchLibrary.incomplete")}
                </div>
              </div>
              <div className="flex min-w-0 flex-col items-center justify-between gap-2">
                <Logo name={match.awayName} src={match.awayLogo} size={48} />
                <TeamName name={match.awayName} />
              </div>
            </div>
            <MatchStatistics match={match} />
            <PlayerOfTheMatch match={match} />
            <section className="shrink-0 space-y-2 border-t pt-3 text-xs">
              <h4 className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                {t("matchLibrary.archiveInformation")}
              </h4>
              {[
                [t("matchLibrary.fileSize"), formatSize(match.fileSizeBytes)],
                [t("matchLibrary.version"), match.version ?? "—"],
                [t("matchLibrary.frames"), match.frameCount.toLocaleString()],
              ].map(([k, v]) => (
                <div className="flex justify-between gap-2" key={k}>
                  <span className="text-muted-foreground">{k}</span>
                  <span className="text-right font-mono text-[11px]">{v}</span>
                </div>
              ))}
            </section>
          </div>
        </div>
      )}
    </aside>
  )
}
