import { useEffect, useState } from 'react'

import { sessionFinishedPulseService } from '#src/renderer/src/business/service/session-finished-pulse-service'

export const useSessionFinishedPulse = (params: { finishedAtMs?: number; pulseMs: number }): boolean => {
  const { finishedAtMs, pulseMs } = params
  const [isPulsing, setIsPulsing] = useState((): boolean => {
    return sessionFinishedPulseService.isPulsing({ finishedAtMs, nowMs: Date.now(), pulseMs })
  })
  const [pulseEndCheckCount, setPulseEndCheckCount] = useState(0)

  useEffect(() => {
    const nowMs = Date.now()
    const isPulsingNow = sessionFinishedPulseService.isPulsing({ finishedAtMs, nowMs, pulseMs })

    setIsPulsing(isPulsingNow)

    if (finishedAtMs === undefined || !isPulsingNow) {
      return
    }

    const timeoutId = setTimeout(
      () => {
        const isStillPulsing = sessionFinishedPulseService.isPulsing({ finishedAtMs, nowMs: Date.now(), pulseMs })

        setIsPulsing(isStillPulsing)

        if (isStillPulsing) {
          setPulseEndCheckCount((currentCount) => {
            return currentCount + 1
          })
        }
      },
      finishedAtMs + pulseMs - nowMs,
    )

    return () => {
      clearTimeout(timeoutId)
    }
  }, [finishedAtMs, pulseEndCheckCount, pulseMs])

  return isPulsing
}
