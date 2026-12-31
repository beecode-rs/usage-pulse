// Contract for the usage IPC handlers.
// The contractor resolves flat callable subjects, so the terms drive the
// scenario functions in __tests__/_usage-contract-harness.ts.
// The harness calls the handlers directly (they ignore the ipc event) and
// spies getHistoryGroup and clearHistory on the usage dashboard service
// (recording their calls and answering one history fixture), so no database or
// remote desktop is needed. Each scenario answers a flat summary, because the
// contractor compares top-level scalars and scalar arrays only.

import { type IpcMainInvokeEvent } from 'electron'
import { type MockInstance, vi } from 'vitest'

import { usageDashboardService } from '#src/main/business/service/usage-dashboard-service'
import { ipcUsage } from '#src/main/controller/ipc/usage'
import { UsageWindowKindMapper } from '#src/shared/business/enum/usage-window-kind-mapper-enum'
import { type UsageHistoryGroupDetailModel } from '#src/shared/business/model/usage-history-model'

// The handlers never read the event, so the tests call them without one.
const dummyEvent = undefined as unknown as IpcMainInvokeEvent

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

export const usageContractHarness = {
  async clearHistory(): Promise<{ delegatedClearCount: number }> {
    let delegatedClearCount = 0
    const clearHistorySpy: MockInstance<typeof usageDashboardService.clearHistory> = vi
      .spyOn(usageDashboardService, 'clearHistory')
      .mockImplementation(() => {
        delegatedClearCount += 1

        return Promise.resolve()
      })

    try {
      await ipcUsage.clearHistory()

      return { delegatedClearCount }
    } finally {
      clearHistorySpy.mockRestore()
    }
  },

  async getHistory(params: { groupIndex: number; trackerId: string; windowKind: string }): Promise<{
    delegatedGroupIndexes: number[]
    delegatedTrackerIds: string[]
    delegatedWindowKinds: string[]
    groupCount: number
    groupIndex: number
    samplesCount: number
  }> {
    const delegatedGroupIndexes: number[] = []
    const delegatedTrackerIds: string[] = []
    const delegatedWindowKinds: string[] = []
    const getHistoryGroupSpy: MockInstance<typeof usageDashboardService.getHistoryGroup> = vi
      .spyOn(usageDashboardService, 'getHistoryGroup')
      .mockImplementation((callParams) => {
        const { groupIndex, trackerId, windowKind } = callParams

        delegatedGroupIndexes.push(groupIndex)
        delegatedTrackerIds.push(trackerId)
        delegatedWindowKinds.push(windowKind)

        return Promise.resolve(historyFixture)
      })

    try {
      const history = await ipcUsage.getHistory(dummyEvent, params)

      return {
        delegatedGroupIndexes,
        delegatedTrackerIds,
        delegatedWindowKinds,
        groupCount: history.groupCount,
        groupIndex: history.groupIndex,
        samplesCount: history.samples.length,
      }
    } finally {
      getHistoryGroupSpy.mockRestore()
    }
  },
}
