import { renderToStaticMarkup } from "react-dom/server"
import { expect, it, vi } from "vitest"
import { HeatmapDerivations } from "@/api/heatmap"
import { SpatialMapPanel } from "@/components/SpatialMapPanel"
import { XgChainPassingNetwork } from "@/components/map/XgChainPassingNetwork"
import type { MatchSnapshot } from "@/types/match"
import { frame } from "../replay/replayTestFixtures"

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

function matchWithHeatmaps(heatmaps: MatchSnapshot["heatmaps"]): MatchSnapshot {
  return {
    matchId: "network",
    clock: { elapsedTick: 100 },
    home: { name: "Home", stats: {} },
    away: { name: "Away", stats: {} },
    events: [],
    players: [],
    tacticalEvents: [],
    heatmaps,
  } as unknown as MatchSnapshot
}

it("mounts the network only while its spatial panel is active", () => {
  const match = matchWithHeatmaps({ grids: new Map(), revision: 0 })
  const panel = (active: boolean) => renderToStaticMarkup(
    <SpatialMapPanel match={match} active={active} isFocusMode={false}
      view="xgChain" onViewChange={() => {}} />
  )
  expect(panel(true)).toContain("data-network-team")
  expect(panel(false)).toBe("")
})

it("invalidates network fallback positions when heatmap means change in a reused grid", () => {
  const heatmaps = new HeatmapDerivations()
  const first = { ...frame(100), possessionTeam: "home" as const }
  heatmaps.appendFrame(first)
  const before = heatmaps.snapshot()
  const oldMean = [...before.grids.values()][0].averageX
  heatmaps.appendFrame({
    ...first,
    tick: 101,
    players: first.players.map((player) => ({ ...player, x: player.x + 1_000 })),
  })
  const after = heatmaps.snapshot()
  expect(before.grids).toBe(after.grids)
  expect([...after.grids.values()][0].averageX).not.toBe(oldMean)

  const props = {
    match: matchWithHeatmaps(before),
    isFocusMode: false,
    selectedTeam: "home",
    selectedRange: "full",
    onViewChange() {},
    onTeamChange() {},
    onRangeChange() {},
  } as const
  const { compare } = XgChainPassingNetwork as unknown as {
    compare: (a: typeof props, b: typeof props) => boolean
  }
  expect(compare(props, { ...props, match: { ...props.match, heatmaps: after } })).toBe(false)
})
