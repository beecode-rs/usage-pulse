import { type ReactElement, useEffect, useState } from 'react'

import { usageClientService } from '#src/renderer/src/business/service/usage-client-service'
import { TrackerAddTrackerDialog } from '#src/renderer/src/ui-component/tracker/add-tracker-dialog'
import { TrackerSettingsDialog } from '#src/renderer/src/ui-component/tracker/settings-dialog'
import { UsageDashboardAddButton } from '#src/renderer/src/ui-component/usage-dashboard/add-button'
import { UsageDashboardProviderUsageCard } from '#src/renderer/src/ui-component/usage-dashboard/provider-usage-card'
import '#src/renderer/src/ui-component/usage-dashboard/usage-dashboard.css'
import { constant } from '#src/renderer/src/util/constant'
import type { SettingsModel } from '#src/shared/business/model/settings-model'
import type { TrackerTriggerResult } from '#src/shared/business/model/tracker-trigger-model'
import type { UsageSnapshot } from '#src/shared/business/model/usage-model'
import { TrackerTriggerService } from '#src/shared/business/service/tracker-trigger-service'

export const UsageDashboard = (): ReactElement => {
  const [snapshot, setSnapshot] = useState<UsageSnapshot | undefined>(undefined)
  const [settings, setSettings] = useState<SettingsModel | undefined>(undefined)
  const [isAddOpen, setIsAddOpen] = useState(false)
  const [nowMs, setNowMs] = useState((): number => {
    return Date.now()
  })
  const [openTrackerId, setOpenTrackerId] = useState<string | undefined>(undefined)
  const [refreshingTrackerIds, setRefreshingTrackerIds] = useState<string[]>([])
  const [triggerResultByTrackerId, setTriggerResultByTrackerId] = useState<
    Record<string, TrackerTriggerResult | undefined>
  >({})

  const loadSettings = async (): Promise<void> => {
    const loadedSettings = await usageClientService.getSettings()

    setSettings(loadedSettings)
  }

  const loadSnapshot = async (): Promise<void> => {
    const currentSnapshot = await usageClientService.getSnapshot()

    setSnapshot(currentSnapshot)
  }

  const refreshTracker = async (params: { trackerId: string }): Promise<void> => {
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
  }

  const toggleTrackerAutoRefresh = async (params: {
    isAutoRefreshPaused: boolean
    trackerId: string
  }): Promise<void> => {
    const { isAutoRefreshPaused, trackerId } = params
    const nextSettings = await usageClientService.setTrackerPaused({
      isAutoRefreshPaused: !isAutoRefreshPaused,
      trackerId,
    })

    setSettings(nextSettings)
  }

  const triggerTracker = async (params: { trackerId: string }): Promise<void> => {
    const { trackerId } = params
    setTriggerResultByTrackerId((currentResults) => {
      return { ...currentResults, [trackerId]: undefined }
    })

    const triggerResult = await usageClientService.triggerTracker({ trackerId })

    setTriggerResultByTrackerId((currentResults) => {
      return { ...currentResults, [trackerId]: triggerResult }
    })
  }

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

  useEffect(() => {
    const intervalId = setInterval(() => {
      setNowMs(Date.now())
    }, constant.ui.fastNowTickIntervalMs)

    return () => {
      clearInterval(intervalId)
    }
  }, [])

  const hasSnapshot = snapshot !== undefined
  const isEmpty = settings?.trackers.length === 0
  const providerSnapshots = snapshot?.providers ?? []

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

          return (
            <UsageDashboardProviderUsageCard
              key={providerSnapshot.trackerId}
              isAutoRefreshPaused={trackerConfig?.isAutoRefreshPaused ?? false}
              isTriggering={providerSnapshot.isTriggering ?? false}
              nowMs={nowMs}
              onOpenSettings={() => {
                setOpenTrackerId(providerSnapshot.trackerId)
              }}
              onRefresh={() => {
                void refreshTracker({ trackerId: providerSnapshot.trackerId })
              }}
              onToggleAutoRefresh={() => {
                void toggleTrackerAutoRefresh({
                  isAutoRefreshPaused: trackerConfig?.isAutoRefreshPaused ?? false,
                  trackerId: providerSnapshot.trackerId,
                })
              }}
              onTrigger={() => {
                void triggerTracker({ trackerId: providerSnapshot.trackerId })
              }}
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
    </div>
  )
}
