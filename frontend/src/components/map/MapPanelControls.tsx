import { useTranslation } from "react-i18next"

import { MultiStateButton } from "@/components/ui/multi-state-button"
import { spatialMapViews, type SpatialMapView } from "@/lib/spatialMapViews"
import type { PositionHeatmapRange, TeamSide } from "@/types/match"

export function MapViewTitle({
  view,
  onViewChange,
}: {
  view: SpatialMapView
  onViewChange: (view: SpatialMapView) => void
}) {
  const { t } = useTranslation()
  const labels = {
    heatmap: t("panels.positionHeatmap"),
    passMap: t("panels.passMap"),
    press: t("panels.press"),
    xgChain: t("panels.xgChain"),
  }
  const action = {
    heatmap: t("mapView.switchToPassMap"),
    passMap: t("mapView.switchToPress"),
    press: t("mapView.switchToXgChain"),
    xgChain: t("mapView.switchToHeatmap"),
  }
  return (
    <MultiStateButton
      value={view}
      onValueChange={onViewChange}
      variant="ghost"
      size="sm"
      className="max-w-full cursor-pointer justify-start px-0 text-sm font-semibold hover:bg-transparent hover:text-primary"
      aria-label={action[view]}
      title={action[view]}
      states={spatialMapViews.map((value) => ({
        value,
        label: labels[value],
      }))}
    />
  )
}

type MapPanelControlsProps = {
  selectedRange: PositionHeatmapRange
  selectedTeam: TeamSide
  onRangeChange: (range: PositionHeatmapRange) => void
  onTeamChange: (team: TeamSide) => void
  heatmapTour?: boolean
  showTeam?: boolean
}

export function MapPanelControls({
  selectedRange,
  selectedTeam,
  onRangeChange,
  onTeamChange,
  heatmapTour = false,
  showTeam = true,
}: MapPanelControlsProps) {
  const { t } = useTranslation()

  return (
    <>
      <MultiStateButton
        data-tour={heatmapTour ? "heatmap-range" : undefined}
        data-tour-state={heatmapTour ? selectedRange : undefined}
        value={selectedRange}
        onValueChange={onRangeChange}
        variant="outline"
        size="sm"
        className="min-w-14 px-2 text-[11px]"
        aria-label={t("heatmap.range")}
        contextMenuClassName="min-w-32"
        states={
          [
            { value: "full", label: t("heatmapRange.full") },
            { value: "half", label: t("heatmapRange.half") },
            { value: "recent15", label: t("heatmapRange.recent15") },
          ] satisfies Array<{ value: PositionHeatmapRange; label: string }>
        }
      />
      {showTeam && (
        <MapTeamControl
          selectedTeam={selectedTeam}
          onTeamChange={onTeamChange}
        />
      )}
    </>
  )
}

export function MapTeamControl({
  selectedTeam,
  onTeamChange,
}: Pick<MapPanelControlsProps, "selectedTeam" | "onTeamChange">) {
  const { t } = useTranslation()
  return (
    <MultiStateButton<TeamSide>
      value={selectedTeam}
      onValueChange={onTeamChange}
      variant="outline"
      size="sm"
      className="min-w-12 px-2 text-[11px]"
      aria-label={t("heatmap.team")}
      contextMenuClassName="min-w-28"
      states={[
        { value: "home", label: t("common.home") },
        { value: "away", label: t("common.away") },
      ]}
    />
  )
}
