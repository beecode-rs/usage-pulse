import { type ReactElement, useEffect, useState } from 'react'

import { refreshProgressService } from '#src/renderer/src/business/service/refresh-progress-service'
import { constant } from '#src/renderer/src/util/constant'

export const SessionsRefreshProgressBar = (props: {
  cycleStartedAtMs?: number
  isAutoRefreshPaused: boolean
  refreshIntervalMs: number
}): ReactElement | undefined => {
  const { cycleStartedAtMs, isAutoRefreshPaused, refreshIntervalMs } = props
  const [nowMs, setNowMs] = useState((): number => {
    return Date.now()
  })

  useEffect(() => {
    if (isAutoRefreshPaused || cycleStartedAtMs === undefined || refreshIntervalMs <= 0) {
      return
    }

    setNowMs(Date.now())

    const intervalId = setInterval(() => {
      setNowMs(Date.now())
    }, constant.ui.fastNowTickIntervalMs)

    return () => {
      clearInterval(intervalId)
    }
  }, [cycleStartedAtMs, isAutoRefreshPaused, refreshIntervalMs])

  if (cycleStartedAtMs === undefined) {
    return undefined
  }

  const percent = refreshProgressService.resolvePercent({
    isAutoRefreshPaused,
    nextRefreshAt: cycleStartedAtMs + refreshIntervalMs,
    nowMs,
    refreshIntervalMs,
  })

  if (percent === undefined) {
    return undefined
  }

  return (
    <div
      aria-label="Time until next sessions refresh"
      aria-valuemax={100}
      aria-valuemin={0}
      aria-valuenow={Math.round(percent)}
      className="sessions-progress-track"
      role="meter"
    >
      <div className="sessions-progress-fill" style={{ width: `${String(percent)}%` }} />
    </div>
  )
}
