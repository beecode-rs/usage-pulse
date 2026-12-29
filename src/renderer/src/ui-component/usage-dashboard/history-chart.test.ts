// Static-markup render tests for UsageDashboardHistoryChart, the SVG of the
// usage history dialog. The geometry lives in usageHistoryChartService (its
// own contract), so these only pin what the component draws: three grid lines,
// the polyline built from the service, and a single point circle for exactly
// one sample.

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { UsageDashboardHistoryChart } from '#src/renderer/src/ui-component/usage-dashboard/history-chart'
import { UsageWindowKindMapper } from '#src/shared/business/enum/usage-window-kind-mapper-enum'
import type { UsageHistorySampleModel } from '#src/shared/business/model/usage-history-model'

const frameEndAt = 3600000

const buildSample = (params: { fetchedAt: number; usedPercent: number }): UsageHistorySampleModel => {
  const { fetchedAt, usedPercent } = params

  return {
    fetchedAt,
    usedPercent,
    windowEndAt: frameEndAt,
    windowKind: UsageWindowKindMapper.FIVE_HOUR_WINDOW,
    windowStartAt: 0,
  }
}

const renderChart = (params: { samples: UsageHistorySampleModel[] }): string => {
  const { samples } = params

  return renderToStaticMarkup(
    createElement(UsageDashboardHistoryChart, {
      samples,
      windowEndAt: frameEndAt,
      windowStartAt: 0,
    }),
  )
}

describe('UsageDashboardHistoryChart [static markup]', () => {
  it('draws the polyline through the service and no point circle for two samples', () => {
    const markup = renderChart({
      samples: [
        buildSample({ fetchedAt: 0, usedPercent: 0 }),
        buildSample({ fetchedAt: frameEndAt, usedPercent: 100 }),
      ],
    })

    expect(markup).toContain('class="usage-history-chart"')
    expect(markup).toContain('viewBox="0 0 360 120"')
    expect(markup).toContain('points="4,116 356,4"')
    expect(markup).not.toContain('<circle')
  })

  it('draws one filled point circle for exactly one sample', () => {
    const markup = renderChart({ samples: [buildSample({ fetchedAt: 0, usedPercent: 50 })] })

    expect(markup).toContain('<circle class="usage-history-chart-point"')
    expect(markup).toContain('r="3"')
  })

  it('draws an empty polyline and three grid lines for no sample', () => {
    const markup = renderChart({ samples: [] })

    expect(markup).toContain('points=""')
    expect(markup.match(/usage-history-chart-grid/g)).toHaveLength(3)
    expect(markup).not.toContain('<circle')
  })
})
