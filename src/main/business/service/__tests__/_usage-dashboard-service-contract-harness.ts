// Contract for the usage dashboard service history routing.
// The contractor resolves flat callable subjects, so the terms drive the
// scenario functions in __tests__/_usage-dashboard-service-contract-harness.ts.
// The harness spies getHistoryGroup on the local history service and getHistory
// on the remote usage service (each records its calls with the trackerId it was
// asked for and answers one fixture), then calls the shared lookup with a local
// and a remote-prefixed trackerId, so no database or remote desktop is needed.
// Each scenario answers a flat summary, because the contractor compares
// top-level scalars and scalar arrays only.

import { vi } from 'vitest'

import { remoteUsageServiceSingleton } from '#src/main/business/service/remote-usage-service-singleton'
import { usageDashboardService } from '#src/main/business/service/usage-dashboard-service'
import { usageHistoryServiceSingleton } from '#src/main/business/service/usage-history-service-singleton'
import { UsageWindowKindMapper } from '#src/shared/business/enum/usage-window-kind-mapper-enum'
import { type UsageHistoryGroupDetailModel } from '#src/shared/business/model/usage-history-model'

const historyFixture: UsageHistoryGroupDetailModel = {
  group: { windowEndAt: 1_700_000_900_000, windowStartAt: 1_700_000_000_000 },
  groupCount: 3,
  groupIndex: 1,
  samples: [
    {
      fetchedAt: 1_700_000_100_000,
      usedPercent: 10,
      windowEndAt: 1_700_000_900_000,
      windowKind: UsageWindowKindMapper.FIVE_HOUR_WINDOW,
      windowStartAt: 1_700_000_000_000,
    },
    {
      fetchedAt: 1_700_000_200_000,
      usedPercent: 20,
      windowEndAt: 1_700_000_900_000,
      windowKind: UsageWindowKindMapper.FIVE_HOUR_WINDOW,
      windowStartAt: 1_700_000_000_000,
    },
  ],
}

type HistoryParams = { groupIndex: number; trackerId: string; windowKind: UsageWindowKindMapper }

export const usageDashboardServiceContractHarness = {
  async getHistoryGroupRouting(params: HistoryParams): Promise<{
    groupCount: number
    groupIndex: number
    groupWindowEndAt: number | undefined
    groupWindowStartAt: number | undefined
    localTrackerIds: string[]
    remoteTrackerIds: string[]
    samplesCount: number
  }> {
    const localTrackerIds: string[] = []
    const remoteTrackerIds: string[] = []
    const localSpy = vi.spyOn(usageHistoryServiceSingleton(), 'getHistoryGroup').mockImplementation((callParams) => {
      localTrackerIds.push(callParams.trackerId)

      return Promise.resolve(historyFixture)
    })
    const remoteSpy = vi.spyOn(remoteUsageServiceSingleton(), 'getHistory').mockImplementation((callParams) => {
      remoteTrackerIds.push(callParams.trackerId)

      return Promise.resolve(historyFixture)
    })

    try {
      const history = await usageDashboardService.getHistoryGroup(params)

      return {
        groupCount: history.groupCount,
        groupIndex: history.groupIndex,
        groupWindowEndAt: history.group?.windowEndAt,
        groupWindowStartAt: history.group?.windowStartAt,
        localTrackerIds,
        remoteTrackerIds,
        samplesCount: history.samples.length,
      }
    } finally {
      localSpy.mockRestore()
      remoteSpy.mockRestore()
    }
  },
}
