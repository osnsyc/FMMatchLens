import type { PressureRow } from "@/components/tactical/shared/core/pressureStats"

export type PressureMetric = {
  id: "matched" | "passRate" | "pressedPasses" | "pressedPassesCompleted"
    | "freePasses" | "freePassesCompleted" | "free" | "success"
  value: (row: PressureRow) => number | undefined
  format?: (value: number) => string
}

function ratio(value: number, total: number) {
  return total > 0 ? (value / total) * 100 : undefined
}

const percent = (value: number) => `${value.toFixed(1)}%`
const matched = ({ ordinary }: PressureRow) => ordinary.pressed + ordinary.free

export const pressurePassRate = (row: PressureRow) => ratio(row.ordinary.pressed, matched(row))
export const pressurePassSuccess = ({ ordinary }: PressureRow) => ratio(ordinary.pressedComplete, ordinary.pressed)

export const pressureStatMetrics: PressureMetric[] = [
  { id: "matched", value: ({ ordinary }) => ordinary.total },
  { id: "passRate", value: pressurePassRate, format: percent },
  { id: "pressedPasses", value: ({ ordinary }) => ordinary.pressed },
  { id: "pressedPassesCompleted", value: ({ ordinary }) => ordinary.pressedComplete },
  { id: "success", value: pressurePassSuccess, format: percent },
  { id: "freePasses", value: ({ ordinary }) => ordinary.free },
  { id: "freePassesCompleted", value: ({ ordinary }) => ordinary.freeComplete },
  { id: "free", value: ({ ordinary }) => ratio(ordinary.freeComplete, ordinary.free), format: percent },
]

export const teamPressureStatMetrics = pressureStatMetrics.filter((metric) => metric.id !== "matched")
