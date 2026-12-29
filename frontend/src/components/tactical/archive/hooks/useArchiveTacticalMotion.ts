import { useEffect, useRef } from "react"
import type {
  ReplayMotionSource,
  ReplayMotionStatus,
} from "@/api/replay/replayMotionSource"
import type { PixiTacticalRenderer } from "@/components/tactical/PixiTacticalRenderer"
import { ArchiveMotionSession } from "@/components/tactical/archive/runtime/archiveMotionSession"
import type { MatchPlayer } from "@/types/match"
import type { TacticalMotionFrame } from "@/components/tactical/shared/core/types"
import {
  DEFAULT_BALL_RENDER_CONFIG,
  type BallRenderConfig,
} from "@/components/tactical/shared/core/ballMotion"

export function useArchiveTacticalMotion(
  renderer: PixiTacticalRenderer | null,
  source: ReplayMotionSource | undefined,
  enabled: boolean,
  players: ReadonlyMap<number, MatchPlayer>,
  onStatus?: (status: ReplayMotionStatus) => void,
  ballConfig: BallRenderConfig = DEFAULT_BALL_RENDER_CONFIG
) {
  const latest = useRef({ players, onStatus })
  const redraw = useRef<(() => void) | undefined>(undefined)
  const ballConfigRef = useRef(ballConfig)
  const sessionRef = useRef<ArchiveMotionSession | undefined>(undefined)
  useEffect(() => {
    latest.current = { players, onStatus }
    redraw.current?.()
  }, [players, onStatus])
  useEffect(() => {
    ballConfigRef.current = ballConfig
    sessionRef.current?.setBallConfig(ballConfig)
    redraw.current?.()
  }, [ballConfig])
  useEffect(() => {
    if (!renderer || !source || !enabled) return
    const session = new ArchiveMotionSession(ballConfigRef.current)
    sessionRef.current = session
    const media = window.matchMedia("(prefers-reduced-motion: reduce)")
    let status: ReplayMotionStatus | undefined
    let previousFrame: TacticalMotionFrame | undefined
    let seekVersion: number | undefined
    let firstDraw = true
    const render = () => {
      const snapshot = source.getSnapshot()
      if (snapshot.seekVersion !== seekVersion) renderer.clearPressure()
      seekVersion = snapshot.seekVersion
      const result = session.sample(
        snapshot,
        latest.current.players,
        media.matches
      )
      if (
        result.frame &&
        (result.frame !== previousFrame || status !== result.status)
      )
        renderer.renderMotionFrame(
          result.frame,
          result.ballRotation,
          result.status !== "playing"
        )
      else if (!result.frame && (firstDraw || previousFrame))
        renderer.clearMotion()
      previousFrame = result.frame
      firstDraw = false
      if (result.status !== status) {
        status = result.status
        latest.current.onStatus?.(status)
      }
    }
    const unsubscribe = source.subscribe(render)
    redraw.current = render
    media.addEventListener("change", render)
    render()
    return () => {
      unsubscribe()
      redraw.current = undefined
      if (sessionRef.current === session) sessionRef.current = undefined
      media.removeEventListener("change", render)
      session.clear()
      renderer.clearMotion()
    }
  }, [renderer, source, enabled])
}
