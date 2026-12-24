import { useCallback, useEffect, useRef, useState } from "react"

import {
  preprocessReplayArchive,
  type ReplayPreprocessInput,
} from "@/api/replay/replayPreprocessor"
import { ReplaySession } from "@/api/replay/replaySession"
import type { ReplayArchive } from "@/api/replay/replayTypes"
import type { MatchSnapshot } from "@/types/match"
import type { RatingWeightConfiguration } from "@/lib/ratingCalculator"

export function useReplaySession(
  onSnapshot: (snapshot: MatchSnapshot) => void,
  allowLocalAssets = true,
  ratingConfiguration?: RatingWeightConfiguration
) {
  const sessionRef = useRef<ReplaySession | undefined>(undefined)
  const abortRef = useRef<AbortController | undefined>(undefined)
  const generationRef = useRef(0)
  const allowLocalAssetsRef = useRef(allowLocalAssets)
  const ratingConfigurationRef = useRef(ratingConfiguration)
  const [preprocessing, setPreprocessing] = useState(false)
  const [progress, setProgress] = useState(0)

  useEffect(() => {
    allowLocalAssetsRef.current = allowLocalAssets
    const snapshot = sessionRef.current?.setAllowLocalAssets(allowLocalAssets)
    if (snapshot) onSnapshot(snapshot)
  }, [allowLocalAssets, onSnapshot])

  useEffect(() => {
    ratingConfigurationRef.current = ratingConfiguration
    const snapshot = sessionRef.current?.setRatingConfiguration(ratingConfiguration)
    if (snapshot) onSnapshot(snapshot)
  }, [ratingConfiguration, onSnapshot])

  const dispose = useCallback(() => {
    generationRef.current += 1
    abortRef.current?.abort()
    abortRef.current = undefined
    sessionRef.current?.dispose()
    sessionRef.current = undefined
    setPreprocessing(false)
    setProgress(0)
  }, [])

  const activate = useCallback(
    (archive: ReplayArchive) => {
      generationRef.current += 1
      abortRef.current?.abort()
      abortRef.current = undefined
      setPreprocessing(false)
      setProgress(0)
      sessionRef.current?.dispose()
      const session = new ReplaySession(archive, {
        allowLocalAssets: allowLocalAssetsRef.current,
        ratingConfiguration: ratingConfigurationRef.current,
      })
      sessionRef.current = session
      if (archive.frameCount > 0) onSnapshot(session.advanceTo(0))
      return archive
    },
    [onSnapshot]
  )

  const prepare = useCallback(async (input: ReplayPreprocessInput, signal?: AbortSignal) => {
    signal?.throwIfAborted()
    const generation = generationRef.current + 1
    generationRef.current = generation
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    const abort = () => controller.abort()
    signal?.addEventListener("abort", abort, { once: true })
    setPreprocessing(true)
    setProgress(0)
    try {
      const archive = await preprocessReplayArchive(input, {
        signal: controller.signal,
        onProgress: (value) => {
          if (generationRef.current === generation) setProgress(value)
        },
      })
      if (generationRef.current !== generation || controller.signal.aborted) {
        return undefined
      }
      return archive
    } finally {
      signal?.removeEventListener("abort", abort)
      if (generationRef.current === generation) {
        setPreprocessing(false)
        setProgress(1)
        abortRef.current = undefined
      }
    }
  }, [])

  const seek = useCallback(
    (index: number) => {
      const session = sessionRef.current
      if (!session) return
      onSnapshot(session.seek(index))
    },
    [onSnapshot]
  )

  const advanceTo = useCallback(
    (index: number) => {
      const session = sessionRef.current
      if (!session) return
      onSnapshot(session.advanceTo(index))
    },
    [onSnapshot]
  )

  useEffect(() => dispose, [dispose])

  return {
    activate,
    prepare,
    seek,
    advanceTo,
    dispose,
    preprocessing,
    progress,
  }
}
