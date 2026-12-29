import type { UsageWindowKindMapper } from '#src/shared/business/enum/usage-window-kind-mapper-enum'

export type UsageHistoryGroupDetailModel = {
  group?: UsageHistoryGroupModel
  groupCount: number
  groupIndex: number
  samples: UsageHistorySampleModel[]
}

export type UsageHistoryGroupModel = {
  windowEndAt: number
  windowStartAt: number
}

export type UsageHistorySampleModel = {
  fetchedAt: number
  totalAmount?: number
  usedAmount?: number
  usedPercent: number
  windowEndAt: number
  windowKind: UsageWindowKindMapper
  windowStartAt: number
}

export type UsageHistoryTargetModel = {
  trackerId: string
  trackerName: string
  windowKind: UsageWindowKindMapper
}
