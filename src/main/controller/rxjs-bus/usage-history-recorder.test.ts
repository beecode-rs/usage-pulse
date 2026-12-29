import { AppEventType } from '#src/main/business/enum/app-event-type-enum'
import { appEventBusSingleton } from '#src/main/business/service/app-event-bus-singleton'
import { usageHistoryServiceSingleton } from '#src/main/business/service/usage-history-service-singleton'
import { rxjsBusRouterSingleton } from '#src/main/controller/rxjs-bus/rxjs-bus-router-singleton'
import { UsageActivityStatus } from '#src/shared/business/enum/usage-activity-status-enum'
import { ProviderIdMapper } from '#src/shared/business/enum/provider-id-mapper-enum'
import { type UsageSnapshot } from '#src/shared/business/model/usage-model'
import { describe, expect, it, vi } from 'vitest'

const snapshot: UsageSnapshot = {
  providers: [
    {
      fetchedAt: 1_700_000_000_000,
      providerId: ProviderIdMapper.CLAUDE,
      status: UsageActivityStatus.OK,
      trackerId: 'tracker-1',
      trackerName: 'Tracker 1',
      usage: [
        { label: '5h', resetAt: 1_700_000_100_000, totalAmount: 100, usedAmount: 10, usedPercent: 10, windowMs: 1000 },
      ],
    },
  ],
}

describe('usage-history-recorder', () => {
  it('records every USAGE_SNAPSHOT and nothing else', () => {
    const recordFetchedSnapshot = vi
      .spyOn(usageHistoryServiceSingleton(), 'recordFetchedSnapshot')
      .mockResolvedValue(undefined)

    try {
      rxjsBusRouterSingleton().register()

      appEventBusSingleton().emit({ payload: snapshot, type: AppEventType.USAGE_SNAPSHOT })
      expect(recordFetchedSnapshot).toHaveBeenCalledTimes(1)
      expect(recordFetchedSnapshot).toHaveBeenCalledWith({ snapshot })

      appEventBusSingleton().emit({ payload: snapshot, type: AppEventType.REMOTE_USAGE_SNAPSHOT })
      expect(recordFetchedSnapshot).toHaveBeenCalledTimes(1)

      rxjsBusRouterSingleton().unregister()
      appEventBusSingleton().emit({ payload: snapshot, type: AppEventType.USAGE_SNAPSHOT })
      expect(recordFetchedSnapshot).toHaveBeenCalledTimes(1)
    } finally {
      vi.restoreAllMocks()
      rxjsBusRouterSingleton().unregister()
    }
  })
})
