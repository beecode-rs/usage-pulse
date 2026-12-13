import { type ReactElement, useEffect, useState } from 'react'

import { refreshProgressService } from '#src/renderer/src/business/service/refresh-progress-service'
import { UsageDashboardRefreshProgressBar } from '#src/renderer/src/ui-component/usage-dashboard/refresh-progress-bar'
import { constant } from '#src/renderer/src/util/constant'

export const DashboardRefreshProgressBar = (props: {
  ariaLabel: string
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

  return <UsageDashboardRefreshProgressBar ariaLabel={ariaLabel} percent={percent} />
}
