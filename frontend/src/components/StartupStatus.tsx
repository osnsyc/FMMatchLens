import { useId, useState, useRef, useLayoutEffect, type ReactNode } from "react"
import { AnimatePresence, motion, useReducedMotion } from "framer-motion"
import { useTranslation } from "react-i18next"
import {
  databaseStartupSteps,
  getStartupDiagnosis,
  startupChecks,
} from "@/api/pluginStartup"
import { usePluginStartup } from "@/api/usePluginStartup"
import { useStoredPreference } from "@/hooks/useStoredPreference"
import { Badge } from "@/components/ui/badge"
import { Card, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@/components/ui/hover-card"
import { Separator } from "@/components/ui/separator"

const statusStyles = {
  passed: "border-transparent bg-status-positive/12 text-status-positive",
  failed: "border-transparent bg-status-negative/12 text-status-negative",
  warning: "border-transparent bg-status-warning/12 text-status-warning",
  pending: "border-transparent bg-muted/55 text-muted-foreground",
  skipped: "border-transparent bg-muted/55 text-muted-foreground",
  blocked: "border-transparent bg-status-warning/12 text-status-warning",
  notRun: "border-transparent bg-muted/55 text-muted-foreground",
}

const beamClass =
  "pointer-events-none absolute overflow-visible fill-none stroke-[color:var(--startup-checklist-highlight)] drop-shadow-[0_0_4px_var(--primary)] transition-opacity duration-200 motion-reduce:transition-none"
const glowClass =
  "pointer-events-none absolute h-px w-[min(12rem,65%)] -translate-1/2 bg-linear-to-r from-transparent via-primary to-transparent drop-shadow-[0_0_4px_var(--primary)] min-[78rem]:h-48 min-[78rem]:max-h-[65%] min-[78rem]:w-px min-[78rem]:bg-linear-to-b"
const pulseClass =
  "absolute inline-flex size-full animate-ping rounded-full bg-primary opacity-60 motion-reduce:animate-none"
const dotClass =
  "relative size-full rounded-full bg-primary shadow-[0_0_5px_var(--primary),0_0_12px_var(--primary)]"

export function StartupStatus({
  expanded,
  onToggle,
  backendUrl,
  liveEnabled,
  children,
}: {
  expanded: boolean
  onToggle: () => void
  backendUrl: string
  liveEnabled: boolean
  children: ReactNode
}) {
  const { t } = useTranslation()
  const id = useId()
  const titleId = `${id}-title`
  const [hintOpen, setHintOpen] = useState(false)
  const [databaseHintOpen, setDatabaseHintOpen] = useState(false)
  const reducedMotion = useReducedMotion()
  const logMotion = {
    initial: { opacity: 0, scale: 0.96 },
    animate: { opacity: 1, scale: 1 },
    exit: { opacity: 0, scale: 0.96 },
    transition: {
      duration: reducedMotion ? 0 : 0.22,
      ease: [0.2, 0, 0, 1] as [number, number, number, number],
    },
  }
  const feed = usePluginStartup(liveEnabled, backendUrl)
  const databaseEnabled =
    (feed?.connection === "disconnected"
      ? feed.settings
      : feed?.startup?.settings
    )?.enableSqliteDatabase === true
  const [databaseExpanded, setDatabaseExpanded] = useStoredPreference(
    "startupChecklist.databaseExpanded",
    true,
    (value) => (typeof value === "boolean" ? value : true)
  )
  const showDatabase = databaseEnabled && databaseExpanded
  const databaseToggleLabel = t(
    databaseExpanded
      ? "startupChecklist.databaseDetails.collapse"
      : "startupChecklist.databaseDetails.expand"
  )
  const logRef = useRef<HTMLDivElement>(null)
  const mainCardRef = useRef<HTMLDivElement>(null)
  const pluginCardRef = useRef<HTMLDivElement>(null)
  const [incoming, setIncoming] = useState({
    top: 0,
    height: 64,
    path: "M0 0 C57 0 39 64 96 64",
    target: 0,
  })
  useLayoutEffect(() => {
    const main = mainCardRef.current
    const logs = logRef.current
    const card = pluginCardRef.current
    if (!expanded || !main || !logs || !card) return
    const measure = () => {
      const delta =
        logs.offsetTop -
        logs.offsetHeight / 2 +
        card.offsetHeight / 2 -
        main.offsetHeight / 2
      const top = Math.min(0, delta)
      const start = -top
      const end = delta - top
      setIncoming({
        top,
        height: Math.max(1, Math.abs(delta)),
        path: `M0 ${start} C57 ${start} 39 ${end} 96 ${end}`,
        target: card.offsetHeight / 2,
      })
    }
    const observer = new ResizeObserver(measure)
    for (const element of [main, logs, card]) observer.observe(element)
    window.addEventListener("resize", measure)
    measure()
    return () => {
      observer.disconnect()
      window.removeEventListener("resize", measure)
    }
  }, [expanded, showDatabase])
  const databaseRowRef = useRef<HTMLLIElement>(null)
  const databaseCardRef = useRef<HTMLDivElement>(null)
  const [databaseCurve, setDatabaseCurve] = useState<{
    path: string
    width: number
    height: number
    startY: number
    endY: number
    endX: number
  }>()
  useLayoutEffect(() => {
    if (!expanded || !showDatabase) return
    const container = logRef.current
    const source = databaseRowRef.current
    const target = databaseCardRef.current
    if (!container || !source || !target) return
    const measure = () => {
      // Normalize the entrance animation's scale so nested containing blocks
      // (including backdrop-filter cards) do not move the connector endpoints.
      const width = container.offsetWidth
      const bounds = container.getBoundingClientRect()
      const sourceBounds = source.getBoundingClientRect()
      const targetBounds = target.getBoundingClientRect()
      const scale = bounds.height / container.offsetHeight || 1
      const startY =
        (sourceBounds.top + sourceBounds.height / 2 - bounds.top) / scale
      const header = target.querySelector<HTMLElement>(
        '[data-slot="card-header"]'
      )
      const endY =
        (targetBounds.top - bounds.top) / scale +
        (header?.offsetHeight ?? 32) / 2
      const endX = (targetBounds.left - bounds.left) / scale
      setDatabaseCurve({
        width: Math.max(width, endX + target.offsetWidth),
        height: Math.max(container.offsetHeight, endY + target.offsetHeight),
        startY,
        endY,
        endX,
        path:
          endX > width
            ? `M${width} ${startY} C${width + 20} ${startY} ${endX - 20} ${endY} ${endX} ${endY}`
            : `M${width} ${startY} C${width + 24} ${startY} ${endX - 24} ${endY} ${endX} ${endY}`,
      })
    }
    const observer = new ResizeObserver(measure)
    observer.observe(container)
    observer.observe(source)
    observer.observe(target)
    window.addEventListener("resize", measure)
    measure()
    return () => {
      observer.disconnect()
      window.removeEventListener("resize", measure)
    }
  }, [expanded, showDatabase])
  const connection = !liveEnabled ? "disabled" : (feed?.connection ?? "waiting")
  const diagnosis = getStartupDiagnosis(liveEnabled, feed)
  const toggleLabel = t(
    expanded ? "startupChecklist.collapse" : "startupChecklist.expand"
  )
  const lines: {
    key: string
    status: keyof typeof statusStyles
    text: string
    statusLabel?: string
  }[] = [
    {
      key: "connection",
      status:
        connection === "connected"
          ? "passed"
          : connection === "disabled"
            ? "skipped"
            : connection === "waiting"
              ? "pending"
              : "failed",
      text: t(`startupChecklist.connection.${connection}`),
    },
    ...startupChecks.map((step) => {
      const check = feed?.startup?.[step]
      const status = check?.status
      return {
        key: step,
        status: status ?? ("notRun" as const),
        text: t(`startupChecklist.steps.${step}`),
        statusLabel:
          step === "database"
            ? check?.reason === "databaseDisabled"
              ? t("startupChecklist.database.disabled")
              : check?.reason === "databaseProcessing" && status === "pending"
                ? t("startupChecklist.database.processing")
                : status === "passed"
                  ? t("startupChecklist.database.completed")
                  : undefined
            : undefined,
      }
    }),
  ]

  return (
    <>
      <div ref={mainCardRef} className="relative w-full">
        <Card className="w-full overflow-hidden border-border/70 bg-card/90 p-0 shadow-2xl backdrop-blur-xl">
          {children}
        </Card>
        <svg
          aria-hidden="true"
          style={{
            opacity: expanded ? 1 : 0,
            top: `calc(50% + ${incoming.top}px)`,
            height: incoming.height,
          }}
          viewBox={`0 0 96 ${incoming.height}`}
          preserveAspectRatio="none"
          className={`${beamClass} top-1/2 left-full hidden h-16 w-(--startup-checklist-gap) min-[78rem]:block`}
        >
          <path
            d={incoming.path}
            strokeWidth="1.5"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <svg
          aria-hidden="true"
          style={{ opacity: expanded ? 1 : 0 }}
          viewBox="0 0 24 44"
          className={`${beamClass} top-full left-1/2 h-11 w-6 min-[78rem]:hidden`}
        >
          <path d="M0 0 C0 29 24 15 24 44" strokeWidth="1.5" />
        </svg>
        <span
          aria-hidden="true"
          className={`${glowClass} top-full left-1/2 min-[78rem]:top-1/2 min-[78rem]:left-full`}
        />
        <HoverCard open={hintOpen} onOpenChange={setHintOpen}>
          <HoverCardTrigger
            render={
              <button
                type="button"
                aria-label={toggleLabel}
                aria-controls={id}
                aria-expanded={expanded}
                onClick={() => {
                  setHintOpen(false)
                  onToggle()
                }}
                className="group absolute top-full left-1/2 z-10 flex size-11 -translate-1/2 cursor-pointer items-center justify-center rounded-full bg-transparent outline-none focus-visible:ring-2 focus-visible:ring-ring min-[78rem]:top-1/2 min-[78rem]:left-full"
              />
            }
          >
            <span
              aria-hidden="true"
              className="relative flex size-2 transition-transform duration-150 group-active:scale-75 motion-reduce:transition-none"
            >
              <span className={pulseClass} />
              <span className={dotClass} />
            </span>
          </HoverCardTrigger>
          <HoverCardContent
            side="bottom"
            sideOffset={6}
            alignOffset={0}
            className="w-auto max-w-72 bg-popover px-2.5 py-1.5 text-xs font-medium text-popover-foreground ring-border"
          >
            {toggleLabel}
          </HoverCardContent>
        </HoverCard>
      </div>

      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            ref={logRef}
            data-database-open={showDatabase}
            key="startup-log"
            id={id}
            {...logMotion}
            inert={!expanded}
            aria-hidden={!expanded}
            className="absolute top-1/2 left-1/2 z-20 max-h-[calc(100svh-6rem)] w-full max-w-64 origin-[calc(50%+1.5rem)_top] -translate-1/2 overflow-y-auto min-[78rem]:left-full min-[78rem]:z-auto min-[78rem]:ml-(--startup-checklist-gap) min-[78rem]:max-h-none min-[78rem]:w-52 min-[78rem]:origin-left min-[78rem]:translate-x-0 min-[78rem]:overflow-visible min-[100rem]:top-[calc(50%+4rem)]"
          >
            <Card
              ref={pluginCardRef}
              role="region"
              aria-labelledby={titleId}
              className="gap-0 overflow-visible bg-card/95 p-0 shadow-xl shadow-(color:--effect-shadow) ring-primary/30 backdrop-blur-xl"
            >
              <CardHeader className="px-3.5 py-2">
                <CardTitle className="before:hidden">
                  <h2 id={titleId}>{t("startupChecklist.title")}</h2>
                </CardTitle>
              </CardHeader>
              <Separator />
              <ol className="divide-y divide-border/65 px-3.5">
                {lines.map(({ key, status, text, statusLabel }) => (
                  <li
                    key={key}
                    ref={key === "database" ? databaseRowRef : undefined}
                    className="relative py-1"
                  >
                    <span
                      className={`flex min-w-0 items-center gap-2.5 ${status === "notRun" ? "text-muted-foreground" : "text-foreground"}`}
                    >
                      <Badge
                        variant="outline"
                        className={`w-14 rounded-sm ${statusStyles[status]}`}
                      >
                        {statusLabel ?? t(`startupChecklist.status.${status}`)}
                      </Badge>
                      <span className="min-w-0 truncate">
                        {text}
                      </span>
                    </span>
                    {key === "database" && databaseEnabled && (
                      <HoverCard
                        open={databaseHintOpen}
                        onOpenChange={setDatabaseHintOpen}
                      >
                        <HoverCardTrigger
                          render={
                            <button
                              type="button"
                              aria-label={databaseToggleLabel}
                              aria-controls={`${id}-database`}
                              aria-expanded={databaseExpanded}
                              onClick={() => {
                                setDatabaseHintOpen(false)
                                setDatabaseExpanded((value) => !value)
                              }}
                              className="group absolute top-1/2 -right-3.5 z-10 flex size-8 translate-x-1/2 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-ring"
                            />
                          }
                        >
                          <span
                            aria-hidden="true"
                            className="relative flex size-1.5"
                          >
                            <span className={pulseClass} />
                            <span className={dotClass} />
                          </span>
                        </HoverCardTrigger>
                        <HoverCardContent
                          side="bottom"
                          sideOffset={6}
                          alignOffset={0}
                          className="w-auto max-w-72 bg-popover px-2.5 py-1.5 text-xs font-medium text-popover-foreground ring-border"
                        >
                          {databaseToggleLabel}
                        </HoverCardContent>
                      </HoverCard>
                    )}
                  </li>
                ))}
              </ol>
              <Separator />
              <CardFooter
                role="region"
                className="flex-col items-start bg-background/55 px-3.5 py-3"
                aria-label={t("startupChecklist.diagnosis.title")}
              >
                <h3 className="text-xs font-semibold">
                  {t("startupChecklist.diagnosis.title")}
                </h3>
                <p className="mt-1 text-muted-foreground" role="status">
                  {t(`startupChecklist.diagnosis.${diagnosis}`, {
                    defaultValue: t(
                      "startupChecklist.diagnosis.hookInstallFailed"
                    ),
                  })}
                </p>
              </CardFooter>
            </Card>
            <AnimatePresence initial={false}>
              {showDatabase && (
                <motion.div
                  key="database-log"
                  {...logMotion}
                  ref={databaseCardRef}
                  id={`${id}-database`}
                  className="relative mt-6 origin-[calc(50%+1.5rem)_top] min-[78rem]:w-52 min-[78rem]:origin-left min-[100rem]:absolute min-[100rem]:top-16 min-[100rem]:left-[calc(100%+3rem)] min-[100rem]:mt-0"
                >
                  <Card
                    role="region"
                    aria-labelledby={`${id}-database-title`}
                    className="gap-0 bg-card/95 p-0 shadow-xl shadow-(color:--effect-shadow) ring-primary/30 backdrop-blur-xl"
                  >
                    <CardHeader className="px-3.5 py-2">
                      <CardTitle className="before:hidden">
                        <h2 id={`${id}-database-title`}>
                          {t("startupChecklist.databaseDetails.title")}
                        </h2>
                      </CardTitle>
                    </CardHeader>
                    <Separator />
                    <ol className="divide-y divide-border/65 px-3.5">
                      {databaseStartupSteps.map((step) => {
                        const check = feed?.startup?.databaseDetails?.[step]
                        const status = check?.status ?? "notRun"
                        const running =
                          status === "pending" &&
                          check?.reason === "databaseProcessing"
                        return (
                          <li
                            key={step}
                            className="flex min-w-0 items-center gap-2 py-1"
                          >
                            <Badge
                              variant="outline"
                              className={`w-14 rounded-sm ${statusStyles[status]}`}
                            >
                              {t(
                                running
                                  ? "startupChecklist.database.processing"
                                  : `startupChecklist.status.${status}`
                              )}
                            </Badge>
                            <span className="min-w-0 truncate">
                              {t(`startupChecklist.databaseDetails.${step}`)}
                            </span>
                          </li>
                        )
                      })}
                    </ol>
                    <Separator />
                    <CardFooter
                      className="bg-background/55 px-3.5 py-3 text-muted-foreground"
                      role="status"
                    >
                      {t(
                        `startupChecklist.diagnosis.${connection === "disconnected" ? "disconnected" : feed?.startup?.database?.status === "passed" ? "databaseCompleted" : feed?.startup?.database?.status === "failed" ? "databaseFailed" : feed?.startup?.database?.status === "blocked" ? "databaseBlocked" : feed?.startup?.database?.reason === "requiresHook" ? "databaseWaiting" : "databaseProcessing"}`
                      )}
                    </CardFooter>
                  </Card>
                </motion.div>
              )}
            </AnimatePresence>
            {showDatabase && databaseCurve && (
              <>
                <svg
                  aria-hidden="true"
                  className={`${beamClass} inset-0 h-full w-full`}
                  style={{
                    height: databaseCurve.height,
                    width: databaseCurve.width,
                  }}
                  viewBox={`0 0 ${databaseCurve.width} ${databaseCurve.height}`}
                  preserveAspectRatio="none"
                >
                  <path
                    d={databaseCurve.path}
                    strokeWidth="1.5"
                    vectorEffect="non-scaling-stroke"
                  />
                </svg>
                {[{ left: databaseCurve.endX, top: databaseCurve.endY }].map(
                  (position, index) => (
                    <span
                      key={index}
                      aria-hidden="true"
                      style={position}
                      className="pointer-events-none absolute flex size-1.5 -translate-1/2"
                    >
                      <span className={pulseClass} />
                      <span className={dotClass} />
                    </span>
                  )
                )}
              </>
            )}
            <span
              aria-hidden="true"
              style={
                {
                  "--plugin-log-anchor": `${incoming.target}px`,
                } as React.CSSProperties
              }
              className={`${glowClass} top-0 left-[calc(50%+1.5rem)] min-[78rem]:top-(--plugin-log-anchor) min-[78rem]:left-0`}
            />
            <span
              aria-hidden="true"
              style={
                {
                  "--plugin-log-anchor": `${incoming.target}px`,
                } as React.CSSProperties
              }
              className="pointer-events-none absolute top-0 left-[calc(50%+1.5rem)] flex size-1.5 -translate-1/2 min-[78rem]:top-(--plugin-log-anchor) min-[78rem]:left-0"
            >
              <span className={pulseClass} />
              <span className={dotClass} />
            </span>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  )
}
