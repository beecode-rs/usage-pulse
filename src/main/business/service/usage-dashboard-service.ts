import { settingsRepoSingleton } from '#src/main/business/repo/settings-repo-singleton'
import { remoteUsageServiceSingleton } from '#src/main/business/service/remote-usage-service-singleton'
import { usageHistoryServiceSingleton } from '#src/main/business/service/usage-history-service-singleton'
import { usagePollServiceSingleton } from '#src/main/business/service/usage-poll-service-singleton'
import { type UsageWindowKindMapper } from '#src/shared/business/enum/usage-window-kind-mapper-enum'
import { type SettingsModel } from '#src/shared/business/model/settings-model'
import { type TrackerTriggerResult } from '#src/shared/business/model/tracker-trigger-model'
import { type UsageHistoryGroupDetailModel } from '#src/shared/business/model/usage-history-model'
import { type UsageSnapshot } from '#src/shared/business/model/usage-model'

// The desktop dashboard sees local and remote trackers. The mobile server reads usagePollServiceSingleton
// directly for state, so remote trackers are never re-exported and remote reads cannot recurse; its
// history route reads through here instead, which fetches remote history on demand and never re-exports it.
export const usageDashboardService = {
  // Remote history lives on its desktop, so clearing removes the local samples only.
  clearHistory: async (): Promise<void> => {
    await usageHistoryServiceSingleton().clearHistory()
  },

  getHistoryGroup: async (params: {
    groupIndex: number
    trackerId: string
    windowKind: UsageWindowKindMapper
  }): Promise<UsageHistoryGroupDetailModel> => {
    const { groupIndex, trackerId, windowKind } = params

    if (remoteUsageServiceSingleton().isRemoteTrackerId({ trackerId })) {
      return await remoteUsageServiceSingleton().getHistory({ groupIndex, trackerId, windowKind })
    }

    return await usageHistoryServiceSingleton().getHistoryGroup({ groupIndex, trackerId, windowKind })
  },

  getSnapshot: (): UsageSnapshot => {
    const localSnapshot = usagePollServiceSingleton().getSnapshot()
    const remoteSnapshot = remoteUsageServiceSingleton().getSnapshot()

    return {
      providers: [...localSnapshot.providers, ...remoteSnapshot.providers],
      remoteServers: remoteSnapshot.remoteServers,
    }
  },

  refreshNow: async (): Promise<void> => {
    await Promise.all([usagePollServiceSingleton().refreshNow(), remoteUsageServiceSingleton().refreshAll()])
  },

  refreshTracker: async (params: { trackerId: string }): Promise<void> => {
    const { trackerId } = params

    if (remoteUsageServiceSingleton().isRemoteTrackerId({ trackerId })) {
      await remoteUsageServiceSingleton().refreshTracker({ trackerId })

      return
    }

    await usagePollServiceSingleton().refreshTracker({ trackerId })
  },

  setTrackerPaused: async (params: { isAutoRefreshPaused: boolean; trackerId: string }): Promise<SettingsModel> => {
    const { isAutoRefreshPaused, trackerId } = params

    if (remoteUsageServiceSingleton().isRemoteTrackerId({ trackerId })) {
      await remoteUsageServiceSingleton().setTrackerPaused({ isAutoRefreshPaused, trackerId })

      return settingsRepoSingleton().fetch()
    }

    return await usagePollServiceSingleton().setTrackerPaused({ isAutoRefreshPaused, trackerId })
  },

  triggerTracker: async (params: { trackerId: string }): Promise<TrackerTriggerResult | undefined> => {
    const { trackerId } = params

    if (remoteUsageServiceSingleton().isRemoteTrackerId({ trackerId })) {
      await remoteUsageServiceSingleton().triggerTracker({ trackerId })

      return undefined
    }

    return await usagePollServiceSingleton().triggerTracker({ trackerId })
  },
}
