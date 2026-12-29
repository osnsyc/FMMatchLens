import { useStoredChoice } from "@/hooks/useStoredPreference"
import { PassMap } from "@/components/PassMap"
import { PressMap } from "@/components/PressMap"
import { ZonePanel } from "@/components/ZonePanel"
import type { SpatialMapView } from "@/components/map/MapPanelControls"
import type {
  MatchSnapshot,
  PositionHeatmapRange,
  TeamSide,
} from "@/types/match"

type SpatialMapPanelProps = {
  match: MatchSnapshot
  active: boolean
  isFocusMode: boolean
  view: SpatialMapView
  onViewChange: (view: SpatialMapView) => void
}

export function SpatialMapPanel({
  match,
  active,
  isFocusMode,
  view,
  onViewChange,
}: SpatialMapPanelProps) {
  const [selectedTeam, setSelectedTeam] = useStoredChoice<TeamSide>(
    "spatialMap.team",
    "home",
    ["home", "away"],
  )
  const [selectedRange, setSelectedRange] =
    useStoredChoice<PositionHeatmapRange>("spatialMap.range", "full", ["full", "half", "recent15"])
  const sharedProps = {
    match,
    selectedTeam,
    selectedRange,
    onViewChange,
    onTeamChange: setSelectedTeam,
    onRangeChange: setSelectedRange,
  }

  if (view === "press") {
    return active ? <PressMap {...sharedProps} isFocusMode={isFocusMode} /> : null
  }

  return view === "passMap" ? (
    <PassMap {...sharedProps} isFocusMode={isFocusMode} />
  ) : (
    <ZonePanel {...sharedProps} isFocusMode={isFocusMode} />
  )
}
