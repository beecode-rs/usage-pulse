import { constant } from '#src/renderer/src/util/constant'
import { type UsageHistorySampleModel } from '#src/shared/business/model/usage-history-model'

export const usageHistoryChartService = {
  resolvePeakUsedPercent(params: { samples: UsageHistorySampleModel[] }): number {
    const { samples } = params

    return samples.reduce((peak, sample) => Math.max(peak, sample.usedPercent), 0)
  },

  resolvePlotPoints(params: { samples: UsageHistorySampleModel[]; windowEndAt: number; windowStartAt: number }): {
    x: number
    y: number
  }[] {
    const { heightPx, maxUsedPercent, paddingPx, widthPx } = constant.usageHistory.chart
    const { samples, windowEndAt, windowStartAt } = params
    const rightEdgePx = widthPx - paddingPx
    const bottomEdgePx = heightPx - paddingPx

    return samples.map((sample) => {
      const frameMs = windowEndAt - windowStartAt
      let x = paddingPx
      if (frameMs !== 0) {
        x = paddingPx + ((sample.fetchedAt - windowStartAt) / frameMs) * (widthPx - 2 * paddingPx)
      }

      const y = bottomEdgePx - (sample.usedPercent / maxUsedPercent) * (heightPx - 2 * paddingPx)

      return {
        x: Math.min(rightEdgePx, Math.max(paddingPx, x)),
        y: Math.min(bottomEdgePx, Math.max(paddingPx, y)),
      }
    })
  },

  resolvePointsAttribute(params: { points: { x: number; y: number }[] }): string {
    const { points } = params

    return points.map((point) => `${String(point.x)},${String(point.y)}`).join(' ')
  },
}
