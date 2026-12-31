import type { UsageWindowKindMapper } from '#src/shared/business/enum/usage-window-kind-mapper-enum'
import type { SettingsModel } from '#src/shared/business/model/settings-model'
import type { TrackerTriggerResult } from '#src/shared/business/model/tracker-trigger-model'
import type { UsageHistoryGroupDetailModel } from '#src/shared/business/model/usage-history-model'
import type { SettingsUpdateListener, UsageSnapshot, UsageUpdateListener } from '#src/shared/business/model/usage-model'

export const usageClientService = {
  clearUsageHistory: (): Promise<void> => {
    return window.usageApi.clearUsageHistory()
  },
  getHistory: (params: {
    groupIndex: number
    trackerId: string
    windowKind: UsageWindowKindMapper
  }): Promise<UsageHistoryGroupDetailModel> => {
    return window.usageApi.getHistory(params)
  },
  getSettings: (): Promise<SettingsModel> => {
    return window.usageApi.getSettings()
  },
  getSnapshot: (): Promise<UsageSnapshot> => {
    return window.usageApi.getSnapshot()
  },
  refreshNow: (): Promise<void> => {
    return window.usageApi.refreshNow()
  },
  refreshTracker: (params: { trackerId: string }): Promise<void> => {
    const { trackerId } = params

    return window.usageApi.refreshTracker({ trackerId })
  },
  saveSettings: (params: { settings: SettingsModel }): Promise<SettingsModel> => {
    const { settings } = params

    return window.usageApi.saveSettings({ settings })
  },
  setTrackerPaused: (params: { isAutoRefreshPaused: boolean; trackerId: string }): Promise<SettingsModel> => {
    const { isAutoRefreshPaused, trackerId } = params

    return window.usageApi.setTrackerPaused({
      isAutoRefreshPaused,
      trackerId,
    })
  },
  subscribeToSettingsUpdates: (params: { onUpdate: SettingsUpdateListener }): (() => void) => {
    const { onUpdate } = params

    return window.usageApi.onSettingsUpdate({ onUpdate })
  },
  subscribeToUsageUpdates: (params: { onUpdate: UsageUpdateListener }): (() => void) => {
    const { onUpdate } = params

    return window.usageApi.onUsageUpdate({ onUpdate })
  },
  triggerTracker: (params: { trackerId: string }): Promise<TrackerTriggerResult | undefined> => {
    const { trackerId } = params

    return window.usageApi.triggerTracker({ trackerId })
  },
}
