import { useCallback, useEffect, useRef, useState } from "react"

import type { RealtimeFrame } from "@/api/realtimeMatch"
import type { TacticalPlayback } from "@/components/tactical/playback/core/types"
import { TacticalPlaybackController } from "@/components/tactical/playback/core/playbackRange"
import { TacticalPlaybackFrameSource } from "@/components/tactical/playback/core/frameProjector"
import type { TacticalMotionFrame } from "@/components/tactical/shared/core/types"

export type LoadTacticalPlaybackFrames = (
  fromTick: number,
  toTick: number,
  signal: AbortSignal
) => Promise<readonly RealtimeFrame[]>

export type TacticalPlaybackRequest = {
  id: string
  fromTick: number
  toTick: number
  build: (frames: readonly RealtimeFrame[]) => TacticalPlayback | null
  project: (frames: readonly RealtimeFrame[]) => readonly TacticalMotionFrame[]
}

export function useTacticalPlayback(loadFrames: LoadTacticalPlaybackFrames) {
  const [playbackResult, setPlaybackResult] = useState<{
    source: LoadTacticalPlaybackFrames
    playback: TacticalPlayback | null
  } | null>(null)
  const [loadingRequest, setLoadingRequest] = useState<{
    source: LoadTacticalPlaybackFrames
    id: string
  } | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const activeRef = useRef<{
    source: LoadTacticalPlaybackFrames
    playback: TacticalPlayback
  } | null>(null)

  // Drop obsolete frame arrays from state immediately when the source changes.
  if (playbackResult && playbackResult.source !== loadFrames)
    setPlaybackResult(null)
  if (loadingRequest && loadingRequest.source !== loadFrames)
    setLoadingRequest(null)

  const clearPlayback = useCallback(() => {
    abortRef.current?.abort()
    abortRef.current = null
    activeRef.current?.playback.frameSource?.dispose()
    activeRef.current = null
    setLoadingRequest(null)
    setPlaybackResult(null)
  }, [])

  const startPlayback = useCallback(
    (request: TacticalPlaybackRequest) => {
      abortRef.current?.abort()
      activeRef.current?.playback.frameSource?.dispose()
      activeRef.current = null
      const controller = new AbortController()
      abortRef.current = controller
      setLoadingRequest({ source: loadFrames, id: request.id })
      setPlaybackResult(null)
      void loadFrames(request.fromTick, request.toTick, controller.signal)
        .then((frames) => {
          if (!controller.signal.aborted) {
            const built = request.build(frames)
            const controls = new TacticalPlaybackController(
              built?.contextEvents
            )
            const playback = built
              ? {
                  ...built,
                  controller: controls,
                  frameSource: new TacticalPlaybackFrameSource(
                    built.frames,
                    built.navigationRange ?? {
                      startTick: built.frames[0].tick,
                      endTick: built.frames.at(-1)!.tick,
                    },
                    loadFrames,
                    request.project
                  ),
                }
              : null
            if (playback) {
              controls.publish(playback.frames[0].tick, true, 1)
              activeRef.current = { source: loadFrames, playback }
            }
            setPlaybackResult({
              source: loadFrames,
              playback,
            })
          }
        })
        .catch((error: unknown) => {
          if (
            !controller.signal.aborted &&
            !(error instanceof DOMException && error.name === "AbortError")
          ) {
            console.error("Unable to load tactical playback frames", error)
          }
        })
        .finally(() => {
          if (abortRef.current === controller) {
            abortRef.current = null
            setLoadingRequest(null)
          }
        })
    },
    [loadFrames]
  )

  useEffect(() => {
    return () => {
      const controller = abortRef.current
      abortRef.current = null
      controller?.abort()
      if (activeRef.current?.source === loadFrames) {
        activeRef.current.playback.frameSource?.dispose()
        activeRef.current = null
      }
    }
  }, [loadFrames])

  return {
    playback:
      playbackResult?.source === loadFrames ? playbackResult.playback : null,
    loadingRequestId:
      loadingRequest?.source === loadFrames ? loadingRequest.id : null,
    startPlayback,
    clearPlayback,
  }
}
