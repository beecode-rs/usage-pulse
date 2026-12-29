import { type ReactElement } from 'react'

import { usageHistoryChartService } from '#src/renderer/src/business/service/usage-history-chart-service'
import { constant } from '#src/renderer/src/util/constant'
import type { UsageHistorySampleModel } from '#src/shared/business/model/usage-history-model'

export const UsageDashboardHistoryChart = (props: {
  samples: UsageHistorySampleModel[]
  windowEndAt: number
  windowStartAt: number
}): ReactElement => {
  const { samples, windowEndAt, windowStartAt } = props
  const { heightPx, paddingPx, widthPx } = constant.usageHistory.chart
  const gridLineYs = [paddingPx, heightPx / 2, heightPx - paddingPx]
  const points = usageHistoryChartService.resolvePlotPoints({ samples, windowEndAt, windowStartAt })
  const pointsAttribute = usageHistoryChartService.resolvePointsAttribute({ points })
  const singlePoint = samples.length === 1 ? points[0] : undefined

  return (
    <svg className="usage-history-chart" viewBox={`0 0 ${String(widthPx)} ${String(heightPx)}`}>
      {gridLineYs.map((gridLineY) => {
        return (
          <line
            className="usage-history-chart-grid"
            key={String(gridLineY)}
            x1={paddingPx}
            x2={widthPx - paddingPx}
            y1={gridLineY}
            y2={gridLineY}
          />
        )
      })}
      <polyline className="usage-history-chart-line" points={pointsAttribute} />
      {singlePoint !== undefined && (
        <circle className="usage-history-chart-point" cx={singlePoint.x} cy={singlePoint.y} r="3" />
      )}
    </svg>
  )
}
