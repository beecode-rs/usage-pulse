import { type IpcMainInvokeEvent } from 'electron'
import { z } from 'zod'

import { usageDashboardService } from '#src/main/business/service/usage-dashboard-service'
import { usageHistoryServiceSingleton } from '#src/main/business/service/usage-history-service-singleton'
import { validationUtil } from '#src/main/util/validation-util'
import { UsageWindowKindMapper } from '#src/shared/business/enum/usage-window-kind-mapper-enum'
import { type SettingsModel } from '#src/shared/business/model/settings-model'
import { type TrackerTriggerResult } from '#src/shared/business/model/tracker-trigger-model'
import { type UsageHistoryGroupDetailModel } from '#src/shared/business/model/usage-history-model'
import { type UsageSnapshot } from '#src/shared/business/model/usage-model'

const usageRefreshTrackerParamsSchema = z.object({ trackerId: z.string() })
const usageSetTrackerPausedParamsSchema = z.object({ isAutoRefreshPaused: z.boolean(), trackerId: z.string() })
const usageTriggerTrackerParamsSchema = z.object({ trackerId: z.string() })
const usageGetHistoryParamsSchema = z.object({
  groupIndex: z.number().int().min(0),
  trackerId: z.string().min(1),
  windowKind: z.enum(UsageWindowKindMapper),
})

export const ipcUsage = {
  getHistory: async (_event: IpcMainInvokeEvent, rawParams: unknown): Promise<UsageHistoryGroupDetailModel> => {
    const { groupIndex, trackerId, windowKind } = validationUtil.parse(rawParams, usageGetHistoryParamsSchema)

    return await usageHistoryServiceSingleton().getHistoryGroup({ groupIndex, trackerId, windowKind })
  },

  getSnapshot: (): UsageSnapshot => {
    return usageDashboardService.getSnapshot()
  },

  refresh: async (): Promise<void> => {
    await usageDashboardService.refreshNow()
  },

  refreshTracker: async (_event: IpcMainInvokeEvent, rawParams: unknown): Promise<void> => {
    const { trackerId } = validationUtil.parse(rawParams, usageRefreshTrackerParamsSchema)

    await usageDashboardService.refreshTracker({ trackerId })
  },

  setTrackerPaused: async (_event: IpcMainInvokeEvent, rawParams: unknown): Promise<SettingsModel> => {
    const { isAutoRefreshPaused, trackerId } = validationUtil.parse(rawParams, usageSetTrackerPausedParamsSchema)

    return await usageDashboardService.setTrackerPaused({ isAutoRefreshPaused, trackerId })
  },

  triggerTracker: async (_event: IpcMainInvokeEvent, rawParams: unknown): Promise<TrackerTriggerResult | undefined> => {
    const { trackerId } = validationUtil.parse(rawParams, usageTriggerTrackerParamsSchema)

    return await usageDashboardService.triggerTracker({ trackerId })
  },
}
