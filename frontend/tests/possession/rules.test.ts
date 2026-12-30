import { it, expect } from "vitest"
import {
  controlEvidence,
  restartPhase,
  sortedEvents,
} from "@/api/possession/possessionRules"
import { event, input } from "./fixtures"

it("orders sparse sequence keys by occurrence, including zero", () => {
  const events = [event(0, 7), event(5, 9, 1, "home", 2, 0), event(2, 1)]
  expect(sortedEvents(input(events.toReversed()).nativeEvents)).toEqual(events)
})
it("uses flags only on supported actions", () => {
  expect(controlEvidence(54)).toBe("context")
  expect(controlEvidence(31)).toBe("candidate")
  expect(restartPhase(event(0, 7, 1, "home", 64))).toBeUndefined()
  expect(restartPhase(event(1, 52, 1, "home", 64))).toBe("corner")
  expect(restartPhase(event(2, 1, 1, "home", 16))).toBe("freeKick")
  expect(restartPhase(event(3, 7, 1, "home", 0x109))).toBe("throwIn")
  expect(restartPhase(event(4, 10, 1, "home", 0x08))).toBe("throwIn")
  expect(restartPhase(event(5, 54, 1, "home", 0x08))).toBeUndefined()
})
