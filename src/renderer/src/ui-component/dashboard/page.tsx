import { type ReactElement, useCallback, useEffect, useMemo, useState } from 'react'

import { AppViewIdMapper } from '#src/renderer/src/business/enum/app-view-id-mapper-enum'
import { useTickingNowMs } from '#src/renderer/src/business/hook/use-ticking-now-ms'
import { sessionPresentationService } from '#src/renderer/src/business/service/session-presentation-service'
import { SessionRefreshService } from '#src/renderer/src/business/service/session-refresh-service'
import { sessionsClientService } from '#src/renderer/src/business/service/sessions-client-service'
import { usageClientService } from '#src/renderer/src/business/service/usage-client-service'
import { DashboardEmptyBox } from '#src/renderer/src/ui-component/dashboard/empty-box'
import { DashboardSection } from '#src/renderer/src/ui-component/dashboard/section'
import { DashboardSessionBox } from '#src/renderer/src/ui-component/dashboard/session-box'
import { DashboardSettingsDialog } from '#src/renderer/src/ui-component/dashboard/settings-dialog'
import { DashboardUsageBox } from '#src/renderer/src/ui-component/dashboard/usage-box'
import { SessionsSessionGroup } from '#src/renderer/src/ui-component/sessions/session-group'
import { SessionsSettingsButton } from '#src/renderer/src/ui-component/sessions/settings-button'
import { SessionsStuckSessionDialog } from '#src/renderer/src/ui-component/sessions/stuck-session-dialog'
import { UsageDashboardHistoryDialog } from '#src/renderer/src/ui-component/usage-dashboard/history-dialog'
import '#src/renderer/src/ui-component/dashboard/dashboard.css'
import '#src/renderer/src/ui-component/sessions/sessions.css'
import '#src/renderer/src/ui-component/usage-dashboard/usage-dashboard.css'
import { constant } from '#src/renderer/src/util/constant'
import { SessionStatusMapper } from '#src/shared/business/enum/session-status-mapper-enum'
import type { UsageWindowKindMapper } from '#src/shared/business/enum/usage-window-kind-mapper-enum'
import { type SessionInfo, type SessionSnapshot } from '#src/shared/business/model/session-model'
import type { SettingsModel } from '#src/shared/business/model/settings-model'
import type { TrackerTriggerResult } from '#src/shared/business/model/tracker-trigger-model'
import type { UsageHistoryTargetModel } from '#src/shared/business/model/usage-history-model'
import type { UsageSnapshot } from '#src/shared/business/model/usage-model'
import { TrackerTriggerService } from '#src/shared/business/service/tracker-trigger-service'
import { constant as sharedConstant } from '#src/shared/util/constant'
import { errorUtil } from '#src/shared/util/error-util'

export const DashboardPage = (props: {
  finishedAtBySessionId: Record<string, number>
  onNavigate: (viewId: AppViewIdMapper.SESSIONS | AppViewIdMapper.USAGE) => void
  pulseMs: number
}): ReactElement => {
  const { finishedAtBySessionId, onNavigate, pulseMs } = props

  const [usageSnapshot, setUsageSnapshot] = useState<UsageSnapshot | undefined>(undefined)
  const [sessionSnapshot, setSessionSnapshot] = useState<SessionSnapshot | undefined>(undefined)
  const [expandedSubagentSessionKeys, setExpandedSubagentSessionKeys] = useState<Set<string>>(new Set<string>())
  const [settings, setSettings] = useState<SettingsModel | undefined>(undefined)
  const [isStoppingSession, setIsStoppingSession] = useState(false)
  const [refreshingSessionKeys, setRefreshingSessionKeys] = useState<string[]>([])
  const [refreshingTrackerIds, setRefreshingTrackerIds] = useState<string[]>([])
  const [stuckSession, setStuckSession] = useState<SessionInfo | undefined>(undefined)
  const [stopErrorMessage, setStopErrorMessage] = useState('')
  const [triggerResultByTrackerId, setTriggerResultByTrackerId] = useState<
    Record<string, TrackerTriggerResult | undefined>
  >({})
  const [focusErrorMessage, setFocusErrorMessage] = useState('')
  const [sessionsErrorMessage, setSessionsErrorMessage] = useState('')
  const [isSettingsOpen, setIsSettingsOpen] = useState(false)
  const [historyTarget, setHistoryTarget] = useState<UsageHistoryTargetModel | undefined>(undefined)
  const [isIdleGroupExpanded, setIsIdleGroupExpanded] = useState(false)
  const nowMs = useTickingNowMs({ tickIntervalMs: constant.ui.nowTickIntervalMs })

  const storeSnapshot = useCallback((nextSnapshot: SessionSnapshot): void => {
    setSessionSnapshot(nextSnapshot)
    setExpandedSubagentSessionKeys((previousKeys) => {
      return sessionPresentationService.resolveRetainedSubagentKeys({
        expandedSubagentSessionKeys: previousKeys,
        snapshot: nextSnapshot,
      })
    })
  }, [])

  const loadUsageSnapshot = async (): Promise<void> => {
    try {
      const currentSnapshot = await usageClientService.getSnapshot()

      setUsageSnapshot(currentSnapshot)
    } catch {
      return
    }
  }

  const refreshTracker = async (params: { trackerId: string }): Promise<void> => {
    const { trackerId } = params

    setRefreshingTrackerIds((currentIds) => {
      return [...currentIds, trackerId]
    })

    try {
      await usageClientService.refreshTracker({ trackerId })
    } catch {
      return
    } finally {
      setRefreshingTrackerIds((currentIds) => {
        return currentIds.filter((currentId) => {
          return currentId !== trackerId
        })
      })
    }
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

  const loadSessionsSnapshot = async (): Promise<void> => {
    try {
      const nextSnapshot = await sessionsClientService.resolveSessionsSnapshot()

      storeSnapshot(nextSnapshot)
      setSessionsErrorMessage('')
    } catch (error) {
      setSessionsErrorMessage(errorUtil.resolveMessage(error))
    }
  }

  const handleOpenHistory = (params: {
    trackerId: string
    trackerName: string
    windowKind: UsageWindowKindMapper
  }): void => {
    setHistoryTarget(params)
  }

  const handleToggleSubagents = useCallback((session: SessionInfo): void => {
    const sessionKey = sessionPresentationService.resolveSessionKey({ session })

    setExpandedSubagentSessionKeys((previousKeys) => {
      return sessionPresentationService.resolveToggledSessionKey({ key: sessionKey, keys: previousKeys })
    })
  }, [])

  const focusSession = useCallback(
    async (params: { cwd: string; hostId?: string; name?: string; pid?: number }): Promise<void> => {
      const { cwd, hostId, name, pid } = params
      try {
        await sessionsClientService.focusSession({ cwd, hostId, name, pid })

        setFocusErrorMessage('')
      } catch (error) {
        setFocusErrorMessage(errorUtil.resolveMessage(error))
      }
    },
    [],
  )

  const refreshSession = useCallback(
    async (params: { session: SessionInfo }): Promise<void> => {
      const { session } = params
      const sessionKey = sessionPresentationService.resolveSessionKey({ session })

      setRefreshingSessionKeys((currentKeys) => {
        return [...currentKeys, sessionKey]
      })

      try {
        await new SessionRefreshService().refreshSession({
          nowMs: Date.now(),
          onSnapshot: storeSnapshot,
          onStuckSession: (nextStuckSession) => {
            setStopErrorMessage('')
            setStuckSession(nextStuckSession)
          },
          session,
        })
      } catch (error) {
        setSessionsErrorMessage(errorUtil.resolveMessage(error))
      } finally {
        setRefreshingSessionKeys((currentKeys) => {
          return currentKeys.filter((currentKey) => {
            return currentKey !== sessionKey
          })
        })
      }
    },
    [storeSnapshot],
  )

  const handleFocusSession = useCallback(
    (session: SessionInfo): void => {
      const { cwd, hostId, name, pid } = session

      if (pid === undefined && hostId === undefined && cwd === '') {
        return
      }

      void focusSession({ cwd, hostId, name, pid })
    },
    [focusSession],
  )

  const handleRefreshSession = useCallback(
    (session: SessionInfo): void => {
      void refreshSession({ session })
    },
    [refreshSession],
  )

  const stopStuckSession = async (): Promise<void> => {
    if (stuckSession === undefined) {
      return
    }

    setIsStoppingSession(true)

    try {
      await new SessionRefreshService().stopSession({ onSnapshot: storeSnapshot, session: stuckSession })
      setStuckSession(undefined)
      setStopErrorMessage('')
    } catch (error) {
      setStopErrorMessage(errorUtil.resolveMessage(error))
    } finally {
      setIsStoppingSession(false)
    }
  }

  useEffect(() => {
    const unsubscribe = usageClientService.subscribeToUsageUpdates({
      onUpdate: (updatedSnapshot) => {
        setUsageSnapshot(updatedSnapshot)
      },
    })

    void loadUsageSnapshot()

    return () => {
      unsubscribe()
    }
  }, [])

  useEffect(() => {
    const loadSettings = async (): Promise<void> => {
      try {
        setSettings(await usageClientService.getSettings())
      } catch {
        return
      }
    }

    void loadSettings()

    return usageClientService.subscribeToSettingsUpdates({
      onUpdate: (nextSettings) => {
        setSettings(nextSettings)
      },
    })
  }, [])

  useEffect(() => {
    void loadSessionsSnapshot()
  }, [])

  useEffect(() => {
    return sessionsClientService.subscribeToSessionsUpdates({
      onUpdate: (nextSnapshot) => {
        storeSnapshot(nextSnapshot)
      },
    })
  }, [])

  const providerSnapshots = usageSnapshot?.providers ?? []
  const sessions = sessionSnapshot?.sessions ?? []
  const isLoading = usageSnapshot === undefined && sessionSnapshot === undefined && sessionsErrorMessage === ''
  const isUsageEmpty = usageSnapshot !== undefined && providerSnapshots.length === 0
  const isSessionsEmpty = sessions.length === 0 && (sessionSnapshot !== undefined || sessionsErrorMessage !== '')
  const idleGroupAfterMs = settings?.dashboardIdleGroupAfterMs ?? sharedConstant.dashboardIdleGroup.defaultMs
  const dashboardLayout = useMemo(() => {
    return sessionPresentationService.resolveDashboardLayout({ idleGroupAfterMs, nowMs, sessions })
  }, [idleGroupAfterMs, nowMs, sessions])
  const visibleIdleGroupSessions = dashboardLayout.idleGroupSessions.filter(() => {
    return isIdleGroupExpanded
  })

  const renderSessionBox = (session: SessionInfo): ReactElement => {
    const sessionKey = sessionPresentationService.resolveSessionKey({ session })

    return (
      <DashboardSessionBox
        finishedAtMs={finishedAtBySessionId[session.sessionId]}
        isRefreshing={refreshingSessionKeys.includes(sessionKey)}
        isSubagentsExpanded={expandedSubagentSessionKeys.has(sessionKey)}
        key={sessionKey}
        onFocus={handleFocusSession}
        onRefresh={handleRefreshSession}
        onToggleSubagents={handleToggleSubagents}
        pulseMs={pulseMs}
        session={session}
      />
    )
  }

  return (
    <div className="dashboard dashboard-page">
      <header className="dashboard-header">
        <div>
          <h1 className="dashboard-title">Dashboard</h1>
          <p className="dashboard-subtitle">Usage limits and active sessions at a glance</p>
        </div>
        <div className="dashboard-actions">
          <SessionsSettingsButton
            label="Dashboard settings"
            onClick={() => {
              setIsSettingsOpen(true)
            }}
          />
        </div>
      </header>
      {sessionsErrorMessage !== '' && <p className="dashboard-error">{sessionsErrorMessage}</p>}
      {focusErrorMessage !== '' && <p className="dashboard-error">{focusErrorMessage}</p>}
      <main className="dashboard-sections">
        {isLoading && <p className="dashboard-empty">Loading…</p>}
        {!isLoading && (
          <>
            <DashboardSection title="Usage">
              <>
                {providerSnapshots.map((providerSnapshot) => {
                  const trackerConfig = settings?.trackers.find((tracker) => {
                    return tracker.id === providerSnapshot.trackerId
                  })

                  return (
                    <DashboardUsageBox
                      isAutoRefreshPaused={
                        trackerConfig?.isAutoRefreshPaused ?? providerSnapshot.isAutoRefreshPaused ?? false
                      }
                      isRefreshing={
                        refreshingTrackerIds.includes(providerSnapshot.trackerId) ||
                        (providerSnapshot.isRefreshing ?? false)
                      }
                      isTriggering={providerSnapshot.isTriggering ?? false}
                      key={providerSnapshot.trackerId}
                      onOpenHistory={({ windowKind }) => {
                        handleOpenHistory({
                          trackerId: providerSnapshot.trackerId,
                          trackerName: providerSnapshot.trackerName,
                          windowKind,
                        })
                      }}
                      onRefresh={() => {
                        void refreshTracker({ trackerId: providerSnapshot.trackerId })
                      }}
                      onTrigger={() => {
                        void triggerTracker({ trackerId: providerSnapshot.trackerId })
                      }}
                      providerSnapshot={providerSnapshot}
                      refreshIntervalMs={providerSnapshot.refreshIntervalMs}
                      triggerCommand={
                        trackerConfig === undefined
                          ? ''
                          : new TrackerTriggerService().resolveCommand({ tracker: trackerConfig })
                      }
                      triggerResult={triggerResultByTrackerId[providerSnapshot.trackerId]}
                    />
                  )
                })}
                {isUsageEmpty && (
                  <DashboardEmptyBox
                    label="Set up a tracker to monitor plan usage"
                    onOpen={() => {
                      onNavigate(AppViewIdMapper.USAGE)
                    }}
                    title="Usage"
                  />
                )}
              </>
            </DashboardSection>
            <DashboardSection title="Sessions">
              <>
                {dashboardLayout.sessions.map(renderSessionBox)}
                {dashboardLayout.idleGroupSessions.length > 0 && (
                  <SessionsSessionGroup
                    isExpanded={isIdleGroupExpanded}
                    onToggle={() => {
                      setIsIdleGroupExpanded((isPreviouslyExpanded) => {
                        return !isPreviouslyExpanded
                      })
                    }}
                    status={SessionStatusMapper.IDLE}
                    summaryLabel={sessionPresentationService.resolveDashboardIdleGroupSummary({
                      count: dashboardLayout.idleGroupSessions.length,
                      idleGroupAfterMs,
                    })}
                    title="Idle sessions"
                  >
                    <>{visibleIdleGroupSessions.map(renderSessionBox)}</>
                  </SessionsSessionGroup>
                )}
                {isSessionsEmpty && (
                  <DashboardEmptyBox
                    label="No active sessions detected"
                    onOpen={() => {
                      onNavigate(AppViewIdMapper.SESSIONS)
                    }}
                    title="Sessions"
                  />
                )}
              </>
            </DashboardSection>
          </>
        )}
      </main>
      {isSettingsOpen && (
        <DashboardSettingsDialog
          onClose={() => {
            setIsSettingsOpen(false)
          }}
          onSaved={() => {
            setIsSettingsOpen(false)
          }}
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
      {stuckSession !== undefined && (
        <SessionsStuckSessionDialog
          errorMessage={stopErrorMessage}
          isStopping={isStoppingSession}
          onCancel={() => {
            setStuckSession(undefined)
          }}
          onConfirm={() => {
            void stopStuckSession()
          }}
          session={stuckSession}
        />
      )}
    </div>
  )
}
