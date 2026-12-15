import { TacticalWireState } from "@/components/formation/tactics"
import type { RealtimeFrame } from "./realtimeMatch"
import type { Frame } from "./v1.types"

/** Restore page-local tactics after converting wire integers to dashboard numbers.
 * Existing live/replay rating hydration restores the rating event tails.
 */
export function decodeFramePage(rows: Frame[]): RealtimeFrame[] {
  const tactics = new TacticalWireState()
  return rows.map((item) => {
    if (!item.frame || !item.frameRevision || "patch" in item.frame)
      throw new Error("Incomplete frame or unsupported analysis encoding")
    const frame = item.frame as unknown as RealtimeFrame
    const restored = tactics.hydrate(frame)
    if (
      frame.tacticsUnchangedFrom !== undefined &&
      !frame.legacyFormation &&
      !restored.tactics
    )
      throw new Error("Missing tactical baseline")
    return restored
  })
}
