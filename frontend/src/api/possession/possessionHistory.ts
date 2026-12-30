import type { RealtimeMomentumEvent } from "@/api/realtimeMatch"
import { scorePossession, summarizePossessions } from "./buildPossessions"
import { comparePossessionEvents, sortedEvents } from "./possessionRules"
import type { PossessionInput } from "./possessionTypes"
import { createPossessionSplitter, type PossessionSegment } from "./splitPossessions"

const checkpointInterval = 64
// Late revisions usually touch recent events. Keep rewind storage bounded.
const maxCheckpoints = 16

export class PossessionHistory {
  private readonly events: RealtimeMomentumEvent[]
  private splitter = createPossessionSplitter()
  private readonly scored = new WeakMap<PossessionSegment, ReturnType<typeof scorePossession>>()
  private checkpoints: {
    count: number
    state: ReturnType<ReturnType<typeof createPossessionSplitter>["checkpoint"]>
  }[] = []
  private processed = 0
  private dirtyFrom = Infinity
  private fullTime = false

  constructor(nativeEvents: PossessionInput["nativeEvents"]) {
    this.events = sortedEvents(nativeEvents)
  }

  upsert(event: RealtimeMomentumEvent, previous?: RealtimeMomentumEvent) {
    if (previous) {
      const index = this.lowerBound((item) => comparePossessionEvents(item, previous) >= 0)
      this.dirtyFrom = Math.min(this.dirtyFrom, index)
      if (comparePossessionEvents(event, previous) === 0) {
        this.events[index] = event
        return
      }
      this.events.splice(index, 1)
    }
    const last = this.events.at(-1)
    if (!last || comparePossessionEvents(last, event) < 0) {
      this.events.push(event)
      return
    }
    const index = this.lowerBound((item) => comparePossessionEvents(item, event) >= 0)
    this.events.splice(index, 0, event)
    this.dirtyFrom = Math.min(this.dirtyFrom, index)
  }

  invalidateFrom(tick: number) {
    this.dirtyFrom = Math.min(this.dirtyFrom, this.lowerBound((event) => event.tick >= tick))
  }

  snapshot(input: PossessionInput) {
    const fullTime = input.fullTimeTick != null
    if (fullTime !== this.fullTime) {
      const ended = input.periods.find((period) => period.mode === "ended")
      if (ended) this.invalidateFrom(ended.tick)
      this.fullTime = fullTime
    }
    if (this.dirtyFrom < this.processed) {
      this.checkpoints = this.checkpoints.filter(({ count }) => count <= this.dirtyFrom)
      const checkpoint = this.checkpoints.at(-1)
      if (checkpoint) this.splitter.restore(checkpoint.state)
      else this.splitter = createPossessionSplitter()
      this.processed = checkpoint?.count ?? 0
    }
    while (this.processed < this.events.length) {
      this.splitter.append(this.events[this.processed], input)
      this.processed++
      if (this.processed % checkpointInterval === 0) {
        this.checkpoints.push({ count: this.processed, state: this.splitter.checkpoint() })
        if (this.checkpoints.length > maxCheckpoints) this.checkpoints.shift()
      }
    }
    this.dirtyFrom = Infinity
    return summarizePossessions(input, this.splitter.snapshot(input), this.scored)
  }

  private lowerBound(atOrAfter: (event: RealtimeMomentumEvent) => boolean) {
    let low = 0
    let high = this.events.length
    while (low < high) {
      const middle = (low + high) >>> 1
      if (atOrAfter(this.events[middle])) high = middle
      else low = middle + 1
    }
    return low
  }
}
