export const spatialMapViews = ["heatmap", "passMap", "press", "xgChain"] as const
export type SpatialMapView = (typeof spatialMapViews)[number]

export function nextSpatialMapView(view: SpatialMapView): SpatialMapView {
  return spatialMapViews[
    (spatialMapViews.indexOf(view) + 1) % spatialMapViews.length
  ]
}
