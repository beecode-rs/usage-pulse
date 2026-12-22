import { type ReactElement, useEffect, useState } from 'react'

import { refreshProgressService } from '#src/renderer/src/business/service/refresh-progress-service'
import { constant } from '#src/renderer/src/util/constant'

export const UsageDashboardRefreshProgressBar = (props: {
  ariaLabel?: string
  isAutoRefreshPaused: boolean
  nextRefreshAt?: number
  refreshIntervalMs?: number
}): ReactElement | undefined => {
  const { ariaLabel, isAutoRefreshPaused, nextRefreshAt, refreshIntervalMs } = props
  const [nowMs, setNowMs] = useState((): number => {
    return Date.now()
  })

  useEffect(() => {
    if (
      isAutoRefreshPaused ||
      nextRefreshAt === undefined ||
      refreshIntervalMs === undefined ||
      refreshIntervalMs <= 0
    ) {
      return
    }

    setNowMs(Date.now())

    const intervalId = setInterval(() => {
      setNowMs(Date.now())
    }, constant.ui.fastNowTickIntervalMs)

    return () => {
      clearInterval(intervalId)
    }
  }, [isAutoRefreshPaused, nextRefreshAt, refreshIntervalMs])

  const percent = refreshProgressService.resolvePercent({
    isAutoRefreshPaused,
    nextRefreshAt,
    nowMs,
    refreshIntervalMs,
  })

  if (percent === undefined) {
    return undefined
  }

  const resolvedAriaLabel = ariaLabel ?? 'Time until next auto-refresh'

  return (
    <div
      aria-label={resolvedAriaLabel}
      aria-valuemax={100}
      aria-valuemin={0}
      aria-valuenow={Math.round(percent)}
      className="provider-card-progress-track"
      role="meter"
    >
      <div className="provider-card-progress-fill" style={{ width: `${String(percent)}%` }} />
    </div>
  )
}
