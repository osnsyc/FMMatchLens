import { V1Error } from "@/api/v1Client"
import { useTranslation } from "react-i18next"
const formatSize = (n: number) =>
  n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${(n / 1e6).toFixed(1)} MB`
const formatDate = (s: string) => s || "\u2014"

import {
  useEffect,
  useMemo,
  useState,
  useRef,
  type ReactNode,
  type RefObject,
} from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  ArrowLeft01Icon,
  ArrowRight01Icon,
  Cancel01Icon,
  FolderArchiveIcon,
  RefreshIcon,
  LiveStreaming01Icon,
  FileUploadIcon,
  Search01Icon,
  StarIcon,
  Clock01Icon,
  UserIcon,
  ArrowUp01Icon,
  ArrowDown01Icon,
  UnfoldMoreIcon,
  ViewIcon,
  MinimizeScreenIcon,
} from "@hugeicons/core-free-icons"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogClose,
} from "@/components/ui/dialog"
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select"
import { Input } from "@/components/ui/input"
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/table"
import { cn } from "@/lib/utils"
import {
  defaultQuery,
  type LibraryQuery,
  type LibraryResult,
  type MatchArchive,
  type LibraryRepository,
  type Scope,
  type SortKey,
} from "./types"
import { CompetitionLogo, LiveMatchLabel, Logo } from "./presentation"
import { MatchPreview } from "./MatchPreview"
import { DateRangePicker } from "./DateRangePicker"
import { Checkbox } from "@/components/ui/checkbox"
const prefKey = "fmmatchlens.library-ui-v1"
type Prefs = { query: LibraryQuery; preview: boolean }
type ArchiveColumn = {
  id: string
  header?: ReactNode
  cell: (match: MatchArchive) => ReactNode
}
function readPrefs(): Prefs {
  const defaults = { query: defaultQuery, preview: false }
  try {
    const p = JSON.parse(localStorage.getItem(prefKey) || "null")
    return p
      ? { ...defaults, ...p, query: { ...defaultQuery, ...p.query, page: 0 } }
      : defaults
  } catch {
    return defaults
  }
}
function Choice({
  value,
  options,
  onChange,
  label,
  className,
}: {
  value: string
  options: { value: string; label: string }[]
  onChange: (v: string) => void
  label: string
  className?: string
}) {
  return (
    <Select
      value={value}
      onValueChange={(v) => {
        if (v !== null) onChange(String(v))
      }}
    >
      <SelectTrigger aria-label={label} className={cn("h-8 min-w-0 max-w-full", className)}>
        <SelectValue className="min-w-0">
          <span className="min-w-0 truncate">
            {options.find((o) => o.value === value)?.label ?? value}
          </span>
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem value={o.value} key={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
function Check({
  checked,
  mixed = false,
  onChange,
  label,
}: {
  checked: boolean
  mixed?: boolean
  onChange: (v: boolean) => void
  label: string
}) {
  return (
    <Checkbox
      aria-label={label}
      checked={checked}
      indeterminate={mixed}
      onClick={(e) => e.stopPropagation()}
      onCheckedChange={onChange}
    />
  )
}
function Nav({
  selected,
  children,
  onClick,
}: {
  selected: boolean
  children: ReactNode
  onClick: () => void
}) {
  return (
    <button
      type="button"
      aria-current={selected ? "true" : undefined}
      onClick={onClick}
      className={cn(
        "flex h-auto w-full min-w-0 items-center justify-start gap-2 rounded-[var(--radius-control)] border border-transparent px-2 py-1.5 text-left text-xs transition-none hover:bg-muted/60 active:translate-y-0 active:not-aria-[haspopup]:translate-y-0",
        selected && "border-transparent bg-primary/8 text-foreground"
      )}
    >
      {children}
    </button>
  )
}
function MatchScoreboard({ match: m }: { match: MatchArchive }) {
  const team = (home: boolean) => {
    const name = home ? m.homeName : m.awayName
    const win = home ? m.homeGoals > m.awayGoals : m.awayGoals > m.homeGoals
    const loss = home ? m.homeGoals < m.awayGoals : m.awayGoals < m.homeGoals
    return (
      <span
        className={cn(
          "flex min-w-0 items-center gap-1.5 overflow-hidden whitespace-nowrap",
          home && "flex-row-reverse text-right",
          win && "font-semibold",
          loss && "text-muted-foreground"
        )}
      >
        <Logo name={name} src={home ? m.homeLogo : m.awayLogo} size={18} />
        <span className="truncate">{name}</span>
      </span>
    )
  }
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_3.5rem_minmax(0,1fr)] items-center gap-x-2">
      {team(true)}
      <span
        className="grid w-full grid-cols-[minmax(0,1fr)_1ch_minmax(0,1fr)] items-center font-mono font-semibold whitespace-nowrap tabular-nums"
        aria-label={`${m.homeGoals} – ${m.awayGoals}`}
      >
        <span className="text-right">{m.homeGoals}</span>
        <span className="text-center">–</span>
        <span className="text-left">{m.awayGoals}</span>
      </span>
      {team(false)}
    </div>
  )
}

export interface MatchLibraryDialogProps {
  returnFocusRef: RefObject<HTMLButtonElement | null>
  open: boolean
  onOpenChange: (v: boolean) => void
  repository: LibraryRepository
  onCompact: () => void
  localArchiveName?: string
  onSelectLocalArchive: () => void
  selectedId?: string
  liveClock?: string
  onSelectArchive: (id: string, compactPage?: number) => void
  onSelectLive: () => void
  onOpenLocalFile: () => void
}
export function MatchLibraryDialog({
  returnFocusRef,
  open,
  onOpenChange,
  repository,
  onCompact,
  localArchiveName,
  onSelectLocalArchive,
  selectedId,
  liveClock = "0:00",
  onSelectArchive,
  onSelectLive,
  onOpenLocalFile,
}: MatchLibraryDialogProps) {
  const { t } = useTranslation()
  const [initial] = useState(readPrefs)
  const [query, setQuery] = useState(initial.query)
  const [search, setSearch] = useState(initial.query.search)
  const [preview, setPreview] = useState(initial.preview)
  const [result, setResult] = useState<LibraryResult>()
  const [refreshing, setRefreshing] = useState(false)
  const [revision, setRevision] = useState(0)
  const [requestedPreview, setRequestedPreview] = useState("")
  const [wasOpen, setWasOpen] = useState(open)
  if (wasOpen !== open) {
    setWasOpen(open)
    if (!open) setRequestedPreview("")
  }
  const select = (id: string) => {
    setActiveId(id)
    setRequestedPreview(id)
  }
  const [activeId, setActiveId] = useState(selectedId ?? "")
  const [checked, setChecked] = useState<Set<string>>(new Set())
  const [mutating, setMutating] = useState(false)
  const [notice, setNotice] = useState("")
  const patch = (p: Partial<LibraryQuery>) => {
    setQuery((q) => ({ ...q, ...p, page: p.page ?? 0 }))
    setChecked(new Set())
  }
  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery((q) => (q.search === search ? q : { ...q, search, page: 0 }))
      setChecked(new Set())
    }, 180)
    return () => clearTimeout(timer)
  }, [search])
  useEffect(() => {
    try {
      localStorage.setItem(prefKey, JSON.stringify({ query, preview }))
    } catch {
      /* View preferences are optional. */
    }
  }, [query, preview])
  const listRequest = useMemo(
    () => (open ? { query, repository, selectedId, revision } : undefined),
    [open, query, repository, selectedId, revision]
  )
  const [settledListRequest, setSettledListRequest] =
    useState<typeof listRequest>()
  const [failure, setFailure] = useState<{
    request: typeof listRequest
    message: string
  }>()
  const listPending = !!listRequest && listRequest !== settledListRequest
  const busy = refreshing || listPending
  const error = failure?.request === listRequest ? failure?.message ?? "" : ""
  useEffect(() => {
    if (!listRequest) return
    const { query, repository, selectedId } = listRequest
    const controller = new AbortController()
    repository
      .list(query, controller.signal)
      .then((r) => {
        if (controller.signal.aborted) return
        setResult(r)
        setActiveId((id) =>
          r.items.some((m) => m.matchId === id)
            ? id
            : r.items.some((m) => m.matchId === selectedId)
              ? selectedId!
              : (r.items[0]?.matchId ?? "")
        )
      })
      .catch((e) => {
        if (!controller.signal.aborted) {
          setFailure({ request: listRequest, message: String(e) })
          setResult(undefined)
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setSettledListRequest(listRequest)
      })
    return () => controller.abort()
  }, [listRequest])
  const active = result?.items.find((m) => m.matchId === activeId)
  const competitions = result?.competitions ?? []
  const pageRows = result?.items ?? []
  const allChecked =
    pageRows.length > 0 && pageRows.every((m) => checked.has(m.matchId))
  const someChecked = pageRows.some((m) => checked.has(m.matchId))
  const refreshController = useRef<AbortController | null>(null)
  useEffect(() => () => refreshController.current?.abort(), [repository, open])
  const refresh = async () => {
    refreshController.current?.abort()
    const controller = new AbortController()
    refreshController.current = controller
    if (repository.refresh) {
      setRefreshing(true)
      try {
        await repository.refresh(controller.signal)
        if (controller.signal.aborted) return
      } catch (e) {
        if (!controller.signal.aborted) {
          setFailure({ request: listRequest, message: String(e) })
        }
        return
      } finally {
        if (refreshController.current === controller) setRefreshing(false)
      }
    }
    repository.invalidate?.()
    setChecked(new Set())
    setRevision((r) => r + 1)
  }
  const previewRequest = useMemo(
    () =>
      open &&
      preview &&
      active &&
      requestedPreview === active.matchId &&
      repository.preview
        ? { active, repository }
        : undefined,
    [active, open, preview, repository, requestedPreview]
  )
  const [previewResult, setPreviewResult] = useState<{
    request: NonNullable<typeof previewRequest>
    match?: MatchArchive
    error?: string
  }>()
  const currentPreview =
    previewResult?.request === previewRequest ? previewResult : undefined
  useEffect(() => {
    if (!previewRequest) return
    const { active, repository } = previewRequest
    const controller = new AbortController()
    repository
      .preview?.(active, controller.signal)
      .then((m) => {
        if (!controller.signal.aborted) {
          setPreviewResult({ request: previewRequest, match: m })
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) {
          setPreviewResult({ request: previewRequest, error: String(e) })
        }
      })
    return () => controller.abort()
  }, [previewRequest])
  const action = async (fn: () => Promise<void>) => {
    setMutating(true)
    setFailure(undefined)
    try {
      await fn()
      setResult(await repository.list(query))
    } catch (e) {
      if (e instanceof V1Error && e.status === 412) {
        setResult(undefined)
        setChecked(new Set())
      }
      setFailure({ request: listRequest, message: String(e) })
    } finally {
      setMutating(false)
    }
  }
  const openMatch = (m: MatchArchive) => {
    void repository.markViewed(m.matchId).catch((e) => console.warn(e))
    onSelectArchive(m.matchId, m.compactPage)
    onOpenChange(false)
  }
  const toggle = (id: string, v: boolean) => {
    setChecked((s) => {
      const n = new Set(s)
      if (v) n.add(id)
      else n.delete(id)
      return n
    })
  }
  const sort = (key: SortKey) =>
    patch({
      sort: key,
      desc:
        query.sort === key
          ? !query.desc
          : key === "matchDate" || key === "fileSizeBytes" || key === "goals",
    })
  const sortHead = (label: string, key: SortKey) => (
    <button
      onClick={() => sort(key)}
      className="flex items-center gap-1 hover:text-foreground"
    >
      {label}
      <HugeiconsIcon
        icon={
          query.sort === key
            ? query.desc
              ? ArrowDown01Icon
              : ArrowUp01Icon
            : UnfoldMoreIcon
        }
        className="size-3"
      />
    </button>
  )
  const columns: ArchiveColumn[] = [
    {
      id: "check",
      header: (
        <Check
          checked={allChecked}
          mixed={someChecked && !allChecked}
          label={t("matchLibrary.selectCurrentPage")}
          onChange={(v) => {
            setChecked(v ? new Set(pageRows.map((m) => m.matchId)) : new Set())
          }}
        />
      ),
      cell: (m) => (
        <Check
          checked={checked.has(m.matchId)}
          label={`${t("matchLibrary.select")} ${m.homeName} vs ${m.awayName}`}
          onChange={(v) => toggle(m.matchId, v)}
        />
      ),
    },
    {
      id: "date",
      header: sortHead(t("matchLibrary.date"), "matchDate"),
      cell: (m) => (
        <span className="font-mono text-[11px] whitespace-nowrap">
          {formatDate(m.matchDate)}
        </span>
      ),
    },
    {
      id: "competition",
      header: sortHead(t("matchLibrary.competition"), "competitionName"),
      cell: (m) => (
        <div className="flex items-center gap-1.5">
          <CompetitionLogo
            competition={competitions.find((c) => c.uid === m.competitionUid)}
            match={m}
          />
          <span className="min-w-0 truncate text-[11px] whitespace-nowrap">
            {competitions.find((c) => c.uid === m.competitionUid)?.short ??
              m.competitionName}
          </span>
        </div>
      ),
    },
    {
      id: "stage",
      header: t("matchLibrary.stage"),
      cell: (m) => (
        <span className="block truncate text-[11px] whitespace-nowrap">
          {[m.stageName, m.roundName, m.legName].filter(Boolean).join(" ") ||
            "—"}
        </span>
      ),
    },
    {
      id: "match",
      header: sortHead(t("matchLibrary.match"), "homeName"),
      cell: (m) => <MatchScoreboard match={m} />,
    },
    {
      id: "favorite",
      cell: (m) => (
        <Button
          variant="ghost"
          className="transition-none hover:bg-transparent active:not-aria-[haspopup]:translate-y-0 disabled:opacity-100 dark:hover:bg-transparent"
          size="icon-sm"
          aria-label={
            m.favorite
              ? t("matchLibrary.removeFavorite")
              : t("matchLibrary.addFavorite")
          }
          aria-pressed={m.favorite}
          disabled={mutating}
          onClick={(e) => {
            e.stopPropagation()
            void action(() => repository.setFavorite([m.matchId], !m.favorite))
          }}
        >
          <HugeiconsIcon
            icon={StarIcon}
            className={cn(
              "size-4",
              m.favorite
                ? "fill-current text-status-warning"
                : "text-muted-foreground"
            )}
          />
        </Button>
      ),
    },
  ]
  const scopeOptions: {
    value: Scope
    label: string
    icon: typeof FolderArchiveIcon
  }[] = [
    {
      value: "all",
      label: t("matchLibrary.allMatches"),
      icon: FolderArchiveIcon,
    },
    { value: "mine", label: t("matchLibrary.myMatches"), icon: UserIcon },
    {
      value: "recent",
      label: t("matchLibrary.recentlyViewed"),
      icon: Clock01Icon,
    },
    { value: "favorites", label: t("matchLibrary.favorites"), icon: StarIcon },
  ]
  const currentPage = result?.page ?? query.page
  const pageCount = result?.pageCount ?? 1
  const count = result?.totalCount ?? 0
  const listRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    listRef.current?.scrollTo({ top: 0 })
  }, [
    query.page,
    query.search,
    query.competitionUid,
    query.season,
    query.scope,
    query.sort,
    query.desc,
    query.from,
    query.to,
    query.pageSize,
  ])

  const go = (p: number) =>
    patch({ page: Math.max(0, Math.min(pageCount - 1, p)) })
  const hasFilters = Boolean(query.from || query.to || search)
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="h-[min(870px,90dvh)] w-[min(1440px,95vw)] max-[760px]:h-[96dvh] max-[760px]:w-[98vw]"
        finalFocus={returnFocusRef}
      >
        <header className="flex shrink-0 flex-wrap items-center gap-2 border-b bg-background px-4 py-3">
          <DialogTitle className="text-base font-semibold">
            {t("matchLibrary.matchArchives")}
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            {result?.totalLibrary.toLocaleString() ?? "…"}{" "}
            {t("matchLibrary.matches")}{" "}
            <span className="hidden sm:inline">
              · {result?.seasons.length ?? "…"} {t("matchLibrary.seasons")}
            </span>
          </DialogDescription>
          <div className="ml-auto flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon-lg"
              aria-label={t("matchLibrary.compact")}
              title={t("matchLibrary.compact")}
              onClick={onCompact}
            >
              <HugeiconsIcon icon={MinimizeScreenIcon} />
            </Button>{" "}
            <Button
              variant="ghost"
              size="icon-lg"
              aria-label={t("matchLibrary.refreshArchives")}
              title={t("matchLibrary.refreshArchives")}
              disabled={busy}
              onClick={refresh}
            >
              <HugeiconsIcon
                icon={RefreshIcon}
                className={cn(busy && "animate-spin")}
              />
            </Button>
            <Button
              variant="ghost"
              size="icon-lg"
              aria-label={t("matchLibrary.openLocalFile")}
              title={t("matchLibrary.openLocalFile")}
              onClick={() => {
                onOpenLocalFile()
                onOpenChange(false)
              }}
            >
              <HugeiconsIcon icon={FileUploadIcon} />
            </Button>
            <DialogClose
              render={
                <Button
                  variant="ghost"
                  size="icon-lg"
                  aria-label={t("matchLibrary.closeLibrary")}
                />
              }
            >
              <HugeiconsIcon icon={Cancel01Icon} />
            </DialogClose>
          </div>
        </header>
        <div
          className={cn(
            "relative grid min-h-0 flex-1 grid-cols-[210px_minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)] max-[1100px]:grid-cols-[180px_minmax(0,1fr)] max-[760px]:grid-cols-[142px_minmax(0,1fr)]",
            preview &&
              "min-[761px]:max-[1100px]:grid-cols-[180px_minmax(0,1fr)_240px] min-[1101px]:grid-cols-[210px_minmax(0,1fr)_286px]"
          )}
          data-preview={preview}
        >
          <aside className="row-span-2 grid min-h-0 min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-subgrid border-r bg-background max-[760px]:text-[10px]">
            <div className="flex min-w-0 flex-col justify-center border-b px-2 py-1">
              <Nav
                selected={!selectedId}
                onClick={() => {
                  onSelectLive()
                  onOpenChange(false)
                }}
              >
                <HugeiconsIcon
                  icon={LiveStreaming01Icon}
                  className="size-4 shrink-0 text-primary"
                />
                <LiveMatchLabel title={t("matchLibrary.liveMatch")} clock={liveClock} />
              </Nav>
              {localArchiveName && (
                <Nav
                  selected={!!selectedId?.startsWith("local:")}
                  onClick={() => {
                    onSelectLocalArchive()
                    onOpenChange(false)
                  }}
                >
                  <HugeiconsIcon
                    icon={FileUploadIcon}
                    className="size-4 shrink-0"
                  />
                  <span className="min-w-0 flex-1 truncate" title={localArchiveName}>
                    {localArchiveName}
                  </span>
                </Nav>
              )}
            </div>
            <div className="flex min-h-0 min-w-0 flex-col">
              <div className="min-h-0 min-w-0 flex-1 [scrollbar-width:thin] [scrollbar-color:var(--border)_transparent] space-y-4 overflow-y-auto p-2">
                <section>
                  <h3 className="mb-1.5 px-2 text-[10px] font-medium tracking-wider wrap-anywhere text-muted-foreground uppercase">
                    {t("matchLibrary.library")}
                  </h3>
                  {scopeOptions.map((s) => (
                    <Nav
                      key={s.value}
                      selected={query.scope === s.value}
                      onClick={() =>
                        patch({ scope: s.value, competitionUid: null })
                      }
                    >
                      <HugeiconsIcon icon={s.icon} className="size-4 shrink-0" />
                      <span className="min-w-0 flex-1 truncate">{s.label}</span>
                      {query.scope === s.value && (
                        <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                          {result?.scopeCount.toLocaleString()}
                        </span>
                      )}
                    </Nav>
                  ))}
                </section>
                <section>
                  <h3 className="mb-1.5 px-2 text-[10px] font-medium tracking-wider wrap-anywhere text-muted-foreground uppercase">
                    {t("matchLibrary.season")}
                  </h3>
                  <Choice
                    className="w-full"
                    label={t("matchLibrary.season")}
                    value={query.season}
                    options={[
                      { value: "all", label: t("matchLibrary.allSeasons") },
                      ...(result?.seasons ?? []).map((s) => ({
                        value: s,
                        label: s,
                      })),
                    ]}
                    onChange={(season) => patch({ season, competitionUid: null })}
                  />
                </section>
                {(result?.saves.length ?? 0) > 1 && (
                  <section>
                    <h3 className="mb-1 text-[10px] wrap-anywhere text-muted-foreground uppercase">
                      {t("matchLibrary.career")}
                    </h3>
                    <Choice
                      label={t("matchLibrary.career")}
                      className="w-full"
                      value={query.saveId}
                      options={[
                        { value: "all", label: t("matchLibrary.allCareers") },
                        ...(result?.saves ?? []).map((s) => ({
                          value: s,
                          label: s,
                        })),
                      ]}
                      onChange={(saveId) => patch({ saveId })}
                    />
                  </section>
                )}
                <section>
                  <h3 className="mb-1.5 px-2 text-[10px] font-medium tracking-wider wrap-anywhere text-muted-foreground uppercase">
                    {t("matchLibrary.competitions")}
                  </h3>
                  <Nav
                    selected={query.competitionUid === null}
                    onClick={() => patch({ competitionUid: null })}
                  >
                    <HugeiconsIcon
                      icon={FolderArchiveIcon}
                      className="size-4 shrink-0"
                    />
                    <span className="min-w-0 flex-1 truncate">
                      {t("matchLibrary.allMatches")}
                    </span>
                    <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                      {result?.scopeCount.toLocaleString()}
                    </span>
                  </Nav>
                  {competitions.map((c) => (
                    <Nav
                      key={c.uid}
                      selected={query.competitionUid === c.uid}
                      onClick={() => patch({ competitionUid: c.uid })}
                    >
                      <CompetitionLogo competition={c} size={22} />
                      <span className="min-w-0 flex-1 truncate" title={c.name}>
                        {c.name}
                      </span>
                      <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                        {c.count.toLocaleString()}
                      </span>
                    </Nav>
                  ))}
                </section>
              </div>
              <div className="min-w-0 border-t p-3 text-[11px] wrap-anywhere text-muted-foreground">
                <div>{t("matchLibrary.archiveStorage")}</div>
                <div className="mt-1 font-mono text-sm text-foreground">
                  {formatSize(result?.storageBytes ?? 0)}
                </div>
              </div>
            </div>
          </aside>
          <main className="row-span-2 grid min-h-0 min-w-0 grid-rows-subgrid">
            <div className="flex flex-col justify-center border-b px-2 py-1">
              <div className="overflow-x-auto [scrollbar-width:thin]">
                <div className="flex w-max min-w-full items-center gap-1.5 p-0.5">
                  <Button
                    size="lg"
                    variant="ghost"
                    className={cn(!hasFilters && "invisible")}
                    onClick={() => {
                      setSearch("")
                      patch({ from: "", to: "", search: "" })
                    }}
                  >
                    <HugeiconsIcon icon={Cancel01Icon} />
                    {t("matchLibrary.clearFilters")}
                  </Button>
                  <div className="relative ml-auto w-48 shrink-0">
                    <HugeiconsIcon
                      icon={Search01Icon}
                      className="pointer-events-none absolute top-2 left-2 size-4 text-muted-foreground"
                    />
                    <Input
                      className="w-full pl-8"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder={t(
                        "matchLibrary.searchTeamsCompetitionScore"
                      )}
                      aria-label={t("matchLibrary.searchMatches")}
                    />
                  </div>
                  <Choice
                    label={t("matchLibrary.sortOrder")}
                    value={`${query.sort}:${query.desc}`}
                    options={[
                      {
                        value: "matchDate:true",
                        label: t("matchLibrary.newestFirst"),
                      },
                      {
                        value: "matchDate:false",
                        label: t("matchLibrary.oldestFirst"),
                      },
                      {
                        value: "goals:true",
                        label: t("matchLibrary.mostGoals"),
                      },
                      {
                        value: "homeName:false",
                        label: t("matchLibrary.homeAZ"),
                      },
                      {
                        value: "homeName:true",
                        label: t("matchLibrary.homeZA"),
                      },
                      {
                        value: "competitionName:false",
                        label: t("matchLibrary.competitionAZ"),
                      },
                      {
                        value: "competitionName:true",
                        label: t("matchLibrary.competitionZA"),
                      },
                    ]}
                    onChange={(v) => {
                      const [sort, desc] = v.split(":")
                      patch({ sort: sort as SortKey, desc: desc === "true" })
                    }}
                  />
                  <DateRangePicker
                    from={query.from}
                    to={query.to}
                    onChange={(from, to) => patch({ from, to })}
                  />
                  <Button
                    size="lg"
                    variant={preview ? "secondary" : "outline"}
                    onClick={() => { setRequestedPreview(activeId); setPreview((v) => !v) }}
                    aria-pressed={preview}
                  >
                    <HugeiconsIcon icon={ViewIcon} />{" "}
                    {t("matchLibrary.preview")}
                  </Button>
                </div>
              </div>

              {error && (
                <div
                  role="alert"
                  className="mt-2 flex items-center gap-2 text-xs text-destructive"
                >
                  {error}
                  <Button variant="outline" onClick={refresh}>
                    {t("matchLibrary.retry")}
                  </Button>
                </div>
              )}
              {notice && (
                <div
                  role="status"
                  className="mt-1 text-[11px] text-muted-foreground"
                >
                  {notice}
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => setNotice("")}
                  >
                    {t("matchLibrary.dismiss")}
                  </Button>
                </div>
              )}
            </div>
            <div className="flex min-h-0 flex-col">
              <div
                ref={listRef}
                className="relative min-h-0 flex-1 [scrollbar-width:thin] [scrollbar-color:var(--border)_transparent] overflow-auto px-2"
                aria-busy={busy}
              >
                <Table className="min-w-[900px] table-fixed">
                  <colgroup>
                    <col className="w-14" />
                    <col className="w-24" />
                    <col className="w-[180px]" />
                    <col className="w-32" />
                    <col />
                    <col className="w-10" />
                  </colgroup>
                  <TableHeader>
                    <TableRow>
                      {columns.map((column) => (
                        <TableHead
                          key={column.id}
                          onClick={
                            column.id === "check"
                              ? (e) => {
                                  if (
                                    (e.target as HTMLElement).closest(
                                      "[data-slot=checkbox]"
                                    )
                                  )
                                    return
                                  setChecked(
                                    allChecked
                                      ? new Set()
                                      : new Set(pageRows.map((m) => m.matchId))
                                  )
                                }
                              : undefined
                          }
                          className={cn(
                            "h-9 py-0",
                            column.id === "check" && "w-14 min-w-14"
                          )}
                        >
                          <div className="flex items-center">
                            {column.header}
                          </div>
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {pageRows.map((match) => (
                      <TableRow
                        key={match.matchId}
                        data-active={match.matchId === activeId}
                        data-duplicate={
                          match.duplicateGroupId != null || undefined
                        }
                        style={
                          match.duplicateGroupId != null
                            ? {
                                backgroundColor:
                                  "color-mix(in srgb, var(--status-negative) 18%, transparent)",
                              }
                            : undefined
                        }
                        aria-selected={match.matchId === activeId}
                        tabIndex={0}
                        onClick={() => select(match.matchId)}
                        onKeyDown={(e) => {
                          if (e.target !== e.currentTarget) return
                          if (e.key === "Enter" || e.key === " ") {
                            select(match.matchId)
                            e.preventDefault()
                          }
                          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                            e.preventDefault()
                            const next =
                              e.key === "ArrowDown"
                                ? e.currentTarget.nextElementSibling
                                : e.currentTarget.previousElementSibling
                            if (next instanceof HTMLElement) {
                              next.focus()
                              select(next.dataset.id ?? match.matchId)
                            }
                          }
                        }}
                        data-id={match.matchId}
                        className="cursor-pointer outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset data-[active=true]:bg-accent/50"
                      >
                        {columns.map((column) => (
                          <TableCell
                            className={cn(
                              "py-1.5",
                              column.id === "check" &&
                                "w-14 min-w-14 cursor-pointer text-center"
                            )}
                            onClick={
                              column.id === "check"
                                ? (e) => {
                                    if (
                                      (e.target as HTMLElement).closest(
                                        "[data-slot=checkbox]"
                                      )
                                    )
                                      return
                                    e.stopPropagation()
                                    toggle(
                                      match.matchId,
                                      !checked.has(match.matchId)
                                    )
                                  }
                                : undefined
                            }
                            key={column.id}
                          >
                            {column.cell(match)}
                          </TableCell>
                        ))}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                {!busy && !pageRows.length && (
                  <div className="grid place-items-center py-16 text-center">
                    <div>
                      <div className="text-sm font-medium">
                        {t("matchLibrary.noMatchingArchives")}
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {t("matchLibrary.tryAnotherTeamSeasonOrCompetition")}
                      </p>
                      <Button
                        variant="outline"
                        className="mt-3"
                        onClick={() => {
                          setSearch("")
                          patch({ ...defaultQuery, season: "all" })
                        }}
                      >
                        {t("matchLibrary.clearFilters")}
                      </Button>
                    </div>
                  </div>
                )}
              </div>
              <footer className="flex shrink-0 flex-wrap items-center gap-2 border-t bg-background px-3 py-2 text-[11px] text-muted-foreground">
                <span className="font-mono">
                  {count ? currentPage * query.pageSize + 1 : 0}–
                  {count ? currentPage * query.pageSize + pageRows.length : 0} /{" "}
                  {count.toLocaleString()}
                </span>
                {checked.size > 0 && (
                  <div className="flex flex-wrap items-center gap-1 text-xs">
                    <strong className="mr-1">
                      {checked.size} {t("matchLibrary.selected")}
                    </strong>
                    <Button
                      variant="outline"
                      disabled={mutating}
                      onClick={() =>
                        void action(() =>
                          repository.setFavorite([...checked], true)
                        )
                      }
                    >
                      <HugeiconsIcon icon={StarIcon} />{" "}
                      {t("matchLibrary.favorite")}
                    </Button>
                    <Button variant="ghost" onClick={() => setChecked(new Set())}>
                      {t("matchLibrary.clear")}
                    </Button>
                  </div>
                )}
                <div className="ml-auto flex items-center gap-1">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("matchLibrary.firstPage")}
                    disabled={currentPage === 0 || busy}
                    onClick={() => go(0)}
                  >
                    <HugeiconsIcon icon={ArrowLeft01Icon} />
                    <HugeiconsIcon icon={ArrowLeft01Icon} />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("matchLibrary.previousPage")}
                    disabled={currentPage === 0 || busy}
                    onClick={() => go(currentPage - 1)}
                  >
                    <HugeiconsIcon icon={ArrowLeft01Icon} />
                  </Button>
                  <span className="font-mono whitespace-nowrap">
                    {t("matchLibrary.pageLabel")} {currentPage + 1} / {pageCount}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("matchLibrary.nextPage")}
                    disabled={currentPage >= pageCount - 1 || busy}
                    onClick={() => go(currentPage + 1)}
                  >
                    <HugeiconsIcon icon={ArrowRight01Icon} />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("matchLibrary.lastPage")}
                    disabled={currentPage >= pageCount - 1 || busy}
                    onClick={() => go(pageCount - 1)}
                  >
                    <HugeiconsIcon icon={ArrowRight01Icon} />
                    <HugeiconsIcon icon={ArrowRight01Icon} />
                  </Button>
                </div>
                <Choice
                  label={t("matchLibrary.pageSize")}
                  value={String(query.pageSize)}
                  options={[15, 25, 50, 100, 200].map((n) => ({
                    value: String(n),
                    label: `${n} / ${t("matchLibrary.pageUnit")}`,
                  }))}
                  onChange={(v) => patch({ pageSize: Number(v) })}
                />
                <Button
                  size="lg"
                  disabled={!active || busy || !!error}
                  onClick={() => active && openMatch(active)}
                >
                  {t("matchLibrary.openMatch")}
                </Button>
              </footer>
            </div>
          </main>
          {preview && (
            <MatchPreview
              error={currentPreview?.error ?? ""}
              match={
                currentPreview?.match?.matchId === active?.matchId
                  ? currentPreview?.match
                  : active
              }
            />
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
