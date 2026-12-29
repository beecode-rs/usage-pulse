import { type ReactElement, useCallback, useEffect, useState } from 'react'

import { useTickingNowMs } from '#src/renderer/src/business/hook/use-ticking-now-ms'
import { usageClientService } from '#src/renderer/src/business/service/usage-client-service'
import { TrackerAddTrackerDialog } from '#src/renderer/src/ui-component/tracker/add-tracker-dialog'
import { TrackerRemoteServerSettingsDialog } from '#src/renderer/src/ui-component/tracker/remote-server-settings-dialog'
import { TrackerSettingsDialog } from '#src/renderer/src/ui-component/tracker/settings-dialog'
import { UsageDashboardAddButton } from '#src/renderer/src/ui-component/usage-dashboard/add-button'
import { UsageDashboardHistoryDialog } from '#src/renderer/src/ui-component/usage-dashboard/history-dialog'
import { UsageDashboardProviderUsageCard } from '#src/renderer/src/ui-component/usage-dashboard/provider-usage-card'
import { UsageDashboardRemoteServerCard } from '#src/renderer/src/ui-component/usage-dashboard/remote-server-card'
import '#src/renderer/src/ui-component/usage-dashboard/usage-dashboard.css'
import { constant } from '#src/renderer/src/util/constant'
import { RemoteServerConnectionStatus } from '#src/shared/business/enum/remote-server-connection-status-enum'
import type { UsageWindowKindMapper } from '#src/shared/business/enum/usage-window-kind-mapper-enum'
import type { SettingsModel } from '#src/shared/business/model/settings-model'
import type { TrackerTriggerResult } from '#src/shared/business/model/tracker-trigger-model'
import type { UsageHistoryTargetModel } from '#src/shared/business/model/usage-history-model'
import type { UsageSnapshot } from '#src/shared/business/model/usage-model'
import { TrackerTriggerService } from '#src/shared/business/service/tracker-trigger-service'

export const UsageDashboard = (): ReactElement => {
  const [snapshot, setSnapshot] = useState<UsageSnapshot | undefined>(undefined)
  const [settings, setSettings] = useState<SettingsModel | undefined>(undefined)
  const [isAddOpen, setIsAddOpen] = useState(false)
  const [openTrackerId, setOpenTrackerId] = useState<string | undefined>(undefined)
  const [openRemoteServerId, setOpenRemoteServerId] = useState<string | undefined>(undefined)
  const [historyTarget, setHistoryTarget] = useState<UsageHistoryTargetModel | undefined>(undefined)
  const [refreshingTrackerIds, setRefreshingTrackerIds] = useState<string[]>([])
  const [triggerResultByTrackerId, setTriggerResultByTrackerId] = useState<
    Record<string, TrackerTriggerResult | undefined>
  >({})
  const nowMs = useTickingNowMs({ tickIntervalMs: constant.ui.nowTickIntervalMs })

  const loadSettings = async (): Promise<void> => {
    const loadedSettings = await usageClientService.getSettings()

    setSettings(loadedSettings)
  }

  const loadSnapshot = async (): Promise<void> => {
    const currentSnapshot = await usageClientService.getSnapshot()

    setSnapshot(currentSnapshot)
  }

  const refreshTracker = useCallback(async (params: { trackerId: string }): Promise<void> => {
    const { trackerId } = params

    setRefreshingTrackerIds((currentIds) => {
      return [...currentIds, trackerId]
    })

    await usageClientService.refreshTracker({ trackerId })

    setRefreshingTrackerIds((currentIds) => {
      return currentIds.filter((currentId) => {
        return currentId !== trackerId
      })
    })
  }, [])

  const toggleTrackerAutoRefresh = useCallback(
    async (params: { isAutoRefreshPaused: boolean; trackerId: string }): Promise<void> => {
      const { isAutoRefreshPaused, trackerId } = params
      const nextSettings = await usageClientService.setTrackerPaused({
        isAutoRefreshPaused: !isAutoRefreshPaused,
        trackerId,
      })

      setSettings(nextSettings)
    },
    [],
  )

  const triggerTracker = useCallback(async (params: { trackerId: string }): Promise<void> => {
    const { trackerId } = params
    setTriggerResultByTrackerId((currentResults) => {
      return { ...currentResults, [trackerId]: undefined }
    })

    const triggerResult = await usageClientService.triggerTracker({ trackerId })

    setTriggerResultByTrackerId((currentResults) => {
      return { ...currentResults, [trackerId]: triggerResult }
    })
  }, [])

  const handleOpenProviderSettings = useCallback((params: { remoteServerId?: string; trackerId: string }): void => {
    const { remoteServerId, trackerId } = params

    if (remoteServerId !== undefined) {
      setOpenRemoteServerId(remoteServerId)

      return
    }

    setOpenTrackerId(trackerId)
  }, [])

  const handleOpenHistory = useCallback(
    (params: { trackerId: string; windowKind: UsageWindowKindMapper }): void => {
      const { trackerId, windowKind } = params
      const providerSnapshot = snapshot?.providers.find((candidate) => {
        return candidate.trackerId === trackerId
      })

      if (providerSnapshot === undefined) {
        return
      }

      setHistoryTarget({ trackerId, trackerName: providerSnapshot.trackerName, windowKind })
    },
    [snapshot],
  )

  const handleRefreshTracker = useCallback(
    (params: { trackerId: string }): void => {
      const { trackerId } = params

      void refreshTracker({ trackerId })
    },
    [refreshTracker],
  )

  const handleToggleAutoRefresh = useCallback(
    (params: { isAutoRefreshPaused: boolean; trackerId: string }): void => {
      void toggleTrackerAutoRefresh(params)
    },
    [toggleTrackerAutoRefresh],
  )

  const handleTriggerTracker = useCallback(
    (params: { trackerId: string }): void => {
      const { trackerId } = params

      void triggerTracker({ trackerId })
    },
    [triggerTracker],
  )

  useEffect(() => {
    const unsubscribe = usageClientService.subscribeToUsageUpdates({
      onUpdate: (updatedSnapshot) => {
        setSnapshot(updatedSnapshot)
      },
    })

    void loadSnapshot()

    return () => {
      unsubscribe()
    }
  }, [])

  useEffect(() => {
    const unsubscribe = usageClientService.subscribeToSettingsUpdates({
      onUpdate: (updatedSettings) => {
        setSettings(updatedSettings)
      },
    })

    void loadSettings()

    return () => {
      unsubscribe()
    }
  }, [])

  const hasSnapshot = snapshot !== undefined
  const isEmpty = settings?.trackers.length === 0 && settings.remoteServers.length === 0
  const providerSnapshots = snapshot?.providers ?? []
  const pendingRemoteServers = (snapshot?.remoteServers ?? []).filter((remoteServer) => {
    return remoteServer.status !== RemoteServerConnectionStatus.CONNECTED || remoteServer.providersCount === 0
  })

  return (
    <div className="dashboard">
      <header className="dashboard-header">
        <div>
          <h1 className="dashboard-title">Usage</h1>
          <p className="dashboard-subtitle">Track usage limits for your coding plans</p>
        </div>
        <div className="dashboard-actions">
          <UsageDashboardAddButton
            label="Add tracker"
            onClick={() => {
              setIsAddOpen(true)
            }}
          />
        </div>
      </header>
      <main className="dashboard-grid">
        {providerSnapshots.map((providerSnapshot) => {
          const trackerConfig = settings?.trackers.find((tracker) => {
            return tracker.id === providerSnapshot.trackerId
          })
          const isAutoRefreshPaused =
            trackerConfig?.isAutoRefreshPaused ?? providerSnapshot.isAutoRefreshPaused ?? false

          return (
            <UsageDashboardProviderUsageCard
              key={providerSnapshot.trackerId}
              isAutoRefreshPaused={isAutoRefreshPaused}
              isTriggering={providerSnapshot.isTriggering ?? false}
              nowMs={nowMs}
              onOpenHistory={handleOpenHistory}
              onOpenSettings={handleOpenProviderSettings}
              onRefresh={handleRefreshTracker}
              onToggleAutoRefresh={handleToggleAutoRefresh}
              onTrigger={handleTriggerTracker}
              providerSnapshot={providerSnapshot}
              refreshIntervalMs={providerSnapshot.refreshIntervalMs}
              trackerConfig={trackerConfig}
              triggerCommand={
                trackerConfig === undefined
                  ? ''
                  : new TrackerTriggerService().resolveCommand({ tracker: trackerConfig })
              }
              triggerResult={triggerResultByTrackerId[providerSnapshot.trackerId]}
              isRefreshing={
                refreshingTrackerIds.includes(providerSnapshot.trackerId) || (providerSnapshot.isRefreshing ?? false)
              }
            />
          )
        })}
        {pendingRemoteServers.map((remoteServer) => {
          return (
            <UsageDashboardRemoteServerCard
              key={remoteServer.id}
              onOpenSettings={() => {
                setOpenRemoteServerId(remoteServer.id)
              }}
              remoteServer={remoteServer}
            />
          )
        })}
        {!hasSnapshot && !isEmpty && <p className="dashboard-empty">Loading usage…</p>}
        {isEmpty && (
          <div className="dashboard-empty-state">
            <p className="dashboard-empty">No trackers yet. Add one to start monitoring usage.</p>
            <button
              className="button button-primary"
              onClick={() => {
                setIsAddOpen(true)
              }}
              type="button"
            >
              Add tracker
            </button>
          </div>
        )}
      </main>
      {isAddOpen && (
        <TrackerAddTrackerDialog
          onClose={() => {
            setIsAddOpen(false)
          }}
          onSaved={() => {
            void loadSettings()
          }}
        />
      )}
      {openTrackerId !== undefined && (
        <TrackerSettingsDialog
          onClose={() => {
            setOpenTrackerId(undefined)
          }}
          onSaved={() => {
            void loadSettings()
          }}
          trackerId={openTrackerId}
        />
      )}
      {openRemoteServerId !== undefined && (
        <TrackerRemoteServerSettingsDialog
          onClose={() => {
            setOpenRemoteServerId(undefined)
          }}
          onSaved={() => {
            void loadSettings()
          }}
          remoteServerId={openRemoteServerId}
        />
      )}
      {historyTarget !== undefined && (
        <UsageDashboardHistoryDialog
          onClose={() => {
            setHistoryTarget(undefined)
          }}
          target={historyTarget}
        />
      )}
    </div>
  )
}
