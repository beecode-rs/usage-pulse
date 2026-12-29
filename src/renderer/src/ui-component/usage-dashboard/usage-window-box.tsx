import { type ReactElement, useEffect, useState } from 'react'

import { MenuStatusService } from '#src/renderer/src/business/service/menu-status-service'
import { UsageDashboardHistoryButton } from '#src/renderer/src/ui-component/usage-dashboard/history-button'
import { UsageDashboardUsageBar } from '#src/renderer/src/ui-component/usage-dashboard/usage-bar'
import { constant } from '#src/renderer/src/util/constant'
import { dateUtil } from '#src/renderer/src/util/date-util'
import { UsagePaceUtil } from '#src/renderer/src/util/usage-pace-util'
import { usageResetUtil } from '#src/renderer/src/util/usage-reset-util'
import { usageWindowUtil } from '#src/renderer/src/util/usage-window-util'
import type { UsageWindowKindMapper } from '#src/shared/business/enum/usage-window-kind-mapper-enum'

export const UsageDashboardUsageWindowBox = (props: {
  onOpenHistory?: (params: { windowKind: UsageWindowKindMapper }) => void
  resetAt?: number
  title: string
  totalAmount?: number
  usedAmount?: number
  usedPercent: number
  windowKind?: UsageWindowKindMapper
  windowMs: number
}): ReactElement => {
  const { onOpenHistory, resetAt, title, totalAmount, usedAmount, usedPercent, windowKind, windowMs } = props
  const [now, setNow] = useState(() => {
    return Date.now()
  })

  useEffect(() => {
    const intervalId = setInterval(() => {
      setNow(Date.now())
    }, constant.ui.nowTickIntervalMs)

    return () => {
      clearInterval(intervalId)
    }
  }, [])

  const remainingMs = usageResetUtil.resolveRemainingMs({ now, resetAt })
  const remainingPercent = usageResetUtil.resolveRemainingPercent({ remainingMs, windowMs })
  const paceFillColor = new UsagePaceUtil().resolvePaceColor({ now, resetAt, usedPercent, windowMs })
  const isWindowWarning = new MenuStatusService().isWindowWarning({ now, resetAt, usedPercent, windowMs })

  const resolveBoxClassName = (): string => {
    if (isWindowWarning) {
      return 'usage-window-box is-warning'
    }

    return 'usage-window-box'
  }

  const renderResetBar = (): ReactElement => {
    if (resetAt === undefined) {
      return (
        <UsageDashboardUsageBar
          ariaLabel={`${title} reset inactive`}
          label="Reset"
          percent={0}
          valueText="no active window"
        />
      )
    }

    return (
      <UsageDashboardUsageBar
        ariaLabel={`time until ${title} reset`}
        fillAnchor="right"
        fillColor={paceFillColor}
        label="Reset"
        percent={remainingPercent}
        valueText={usageResetUtil.resolveRemainingText({ remainingMs })}
        valueTooltip={`Resets at ${dateUtil.formatDateTime(resetAt)}`}
      />
    )
  }

  return (
    <div className={resolveBoxClassName()}>
      <div className="usage-window-box-title-row">
        <span className="usage-window-box-title">{title}</span>
        {windowKind !== undefined && onOpenHistory !== undefined && (
          <UsageDashboardHistoryButton
            label={title}
            onClick={() => {
              onOpenHistory({ windowKind })
            }}
          />
        )}
      </div>
      <UsageDashboardUsageBar
        ariaLabel={`${title} usage`}
        fillColor={paceFillColor}
        label="Usage"
        percent={usedPercent}
        valueText={usageWindowUtil.resolveValueText({ totalAmount, usedAmount, usedPercent })}
      />
      {renderResetBar()}
    </div>
  )
}
