import { type ReactElement, useCallback, useEffect, useMemo, useState } from 'react'

import { sessionPresentationService } from '#src/renderer/src/business/service/session-presentation-service'
import { SessionRefreshService } from '#src/renderer/src/business/service/session-refresh-service'
import { sessionsClientService } from '#src/renderer/src/business/service/sessions-client-service'
import { usageClientService } from '#src/renderer/src/business/service/usage-client-service'
import { SessionsAutoRefreshButton } from '#src/renderer/src/ui-component/sessions/auto-refresh-button'
import { SessionsAutoRefreshStatus } from '#src/renderer/src/ui-component/sessions/auto-refresh-status'
import { SessionsFocusSupportFooter } from '#src/renderer/src/ui-component/sessions/focus-support-footer'
import { SessionsRefreshButton } from '#src/renderer/src/ui-component/sessions/refresh-button'
import { SessionsRefreshProgressBar } from '#src/renderer/src/ui-component/sessions/refresh-progress-bar'
import { SessionsSessionCard } from '#src/renderer/src/ui-component/sessions/session-card'
import { SessionsSessionGroup } from '#src/renderer/src/ui-component/sessions/session-group'
import { SessionsSettingsButton } from '#src/renderer/src/ui-component/sessions/settings-button'
import { SessionsSettingsDialog } from '#src/renderer/src/ui-component/sessions/settings-dialog'
import { SessionsSshHostsButton } from '#src/renderer/src/ui-component/sessions/ssh-hosts-button'
import { SessionsSshHostsDialog } from '#src/renderer/src/ui-component/sessions/ssh-hosts-dialog'
import { SessionsStuckSessionDialog } from '#src/renderer/src/ui-component/sessions/stuck-session-dialog'
import '#src/renderer/src/ui-component/sessions/sessions.css'
import '#src/renderer/src/ui-component/usage-dashboard/usage-dashboard.css'
import { type SessionInfo, type SessionSnapshot, type UnreachableHost } from '#src/shared/business/model/session-model'
import { SettingsModel } from '#src/shared/business/model/settings-model'
import { constant as sharedConstant } from '#src/shared/util/constant'
import { errorUtil } from '#src/shared/util/error-util'

const resolveHostErrorsLabel = (hosts: UnreachableHost[]): string => {
  const hostParts = hosts.map((host) => {
    return `${host.hostLabel} (${host.errorMessage})`
  })

  return `SSH host errors: ${hostParts.join(' · ')}`
}

const resolveSubagentsWord = (count: number): string => {
  if (count === 1) {
    return 'subagent'
  }

  return 'subagents'
}

const resolveDisplayedErrorMessage = (params: {
  fetchErrorMessage: string
  snapshot: SessionSnapshot | undefined
}): string => {
  const { fetchErrorMessage, snapshot } = params

  if (fetchErrorMessage !== '') {
    return fetchErrorMessage
  }

  return snapshot?.errorMessage ?? ''
}

const resolveSummaryLabel = (sessions: SessionInfo[]): string => {
  const counts = sessionPresentationService.resolveStatusCounts({ sessions })
  const summaryParts = [
    `${String(sessions.length)} ${sessionPresentationService.resolveSessionsWord({ count: sessions.length })}`,
    `${String(counts.busy)} working`,
    `${String(counts.waiting)} waiting`,
    `${String(counts.idle)} idle`,
  ]

  if (counts.unknown > 0) {
    summaryParts.push(`${String(counts.unknown)} unknown`)
  }

  const remoteCount = sessions.filter((session) => {
    return session.hostId !== undefined
  }).length

  if (remoteCount > 0) {
    summaryParts.push(`${String(remoteCount)} remote`)
  }

  const totalSubagentCount = sessionPresentationService.resolveTotalSubagentCount({ sessions })

  if (totalSubagentCount > 0) {
    summaryParts.push(`${String(totalSubagentCount)} ${resolveSubagentsWord(totalSubagentCount)}`)
  }

  return summaryParts.join(' · ')
}

export const SessionsPage = (props: {
  finishedAtBySessionId: Record<string, number>
  pulseMs: number
}): ReactElement => {
  const { finishedAtBySessionId, pulseMs } = props
  const [snapshot, setSnapshot] = useState<SessionSnapshot | undefined>(undefined)
  const [errorMessage, setErrorMessage] = useState('')
  const [isHostsOpen, setIsHostsOpen] = useState(false)
  const [isSettingsOpen, setIsSettingsOpen] = useState(false)
  const [isStoppingSession, setIsStoppingSession] = useState(false)
  const [refreshingSessionKeys, setRefreshingSessionKeys] = useState<string[]>([])
  const [sessionsFetchedAt, setSessionsFetchedAt] = useState<number | undefined>(undefined)
  const [sessionsCycleRefreshIntervalMs, setSessionsCycleRefreshIntervalMs] = useState<number | undefined>(undefined)
  const [settings, setSettings] = useState<SettingsModel | undefined>(undefined)
  const [stopErrorMessage, setStopErrorMessage] = useState('')
  const [stuckSession, setStuckSession] = useState<SessionInfo | undefined>(undefined)
  const [expandedGroupKeys, setExpandedGroupKeys] = useState<Set<string>>(new Set<string>())
  const [expandedSessionKeys, setExpandedSessionKeys] = useState<Set<string>>(new Set<string>())
  const [expandedSubagentSessionKeys, setExpandedSubagentSessionKeys] = useState<Set<string>>(new Set<string>())

  const storeSnapshot = useCallback((nextSnapshot: SessionSnapshot): void => {
    setSnapshot(nextSnapshot)
    setSessionsFetchedAt(nextSnapshot.fetchedAt)
    setExpandedGroupKeys((previousKeys) => {
      return sessionPresentationService.resolveRetainedGroupKeys({
        expandedGroupKeys: previousKeys,
        snapshot: nextSnapshot,
      })
    })
    setExpandedSubagentSessionKeys((previousKeys) => {
      return sessionPresentationService.resolveRetainedSubagentKeys({
        expandedSubagentSessionKeys: previousKeys,
        snapshot: nextSnapshot,
      })
    })
  }, [])

  const loadSessions = async (): Promise<void> => {
    try {
      const nextSnapshot = await sessionsClientService.listSessions()

      storeSnapshot(nextSnapshot)
      setErrorMessage('')
    } catch (error) {
      setErrorMessage(errorUtil.resolveMessage(error))
    }
  }

  const loadSessionsSnapshot = async (): Promise<void> => {
    try {
      const nextSnapshot = await sessionsClientService.resolveSessionsSnapshot()

      storeSnapshot(nextSnapshot)
      setErrorMessage('')
    } catch (error) {
      setErrorMessage(errorUtil.resolveMessage(error))
    }
  }

  const loadSessionsSettings = async (): Promise<void> => {
    try {
      const loadedSettings = await usageClientService.getSettings()

      setSettings(loadedSettings)
    } catch (error) {
      setErrorMessage(errorUtil.resolveMessage(error))
    }
  }

  const toggleAutoRefresh = async (): Promise<void> => {
    if (settings === undefined) {
      return
    }

    try {
      const nextSettings = await usageClientService.saveSettings({
        settings: new SettingsModel({
          settings: { ...settings, isSessionsAutoRefreshPaused: !settings.isSessionsAutoRefreshPaused },
        }),
      })

      setSettings(nextSettings)
    } catch (error) {
      setErrorMessage(errorUtil.resolveMessage(error))
    }
  }

  const focusSession = useCallback(
    async (params: { cwd: string; hostId?: string; name?: string; pid?: number }): Promise<void> => {
      const { cwd, hostId, name, pid } = params

      try {
        await sessionsClientService.focusSession({ cwd, hostId, name, pid })
      } catch (error) {
        setErrorMessage(errorUtil.resolveMessage(error))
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
        setErrorMessage(errorUtil.resolveMessage(error))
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

  const handleToggleGroup = useCallback((groupKey: string): void => {
    setExpandedGroupKeys((previousKeys) => {
      return sessionPresentationService.resolveToggledSessionKey({ key: groupKey, keys: previousKeys })
    })
  }, [])

  const handleToggleSession = useCallback((session: SessionInfo): void => {
    const sessionKey = sessionPresentationService.resolveSessionKey({ session })

    setExpandedSessionKeys((previousKeys) => {
      return sessionPresentationService.resolveToggledSessionKey({ key: sessionKey, keys: previousKeys })
    })
  }, [])

  const handleToggleSubagents = useCallback((session: SessionInfo): void => {
    const sessionKey = sessionPresentationService.resolveSessionKey({ session })

    setExpandedSubagentSessionKeys((previousKeys) => {
      return sessionPresentationService.resolveToggledSessionKey({ key: sessionKey, keys: previousKeys })
    })
  }, [])

  const refreshIntervalMs = settings?.sessionsRefreshIntervalMs ?? sharedConstant.sessionsRefreshInterval.defaultMs
  const isAutoRefreshPaused = settings?.isSessionsAutoRefreshPaused ?? false

  useEffect(() => {
    void loadSessionsSettings()
  }, [])

  useEffect(() => {
    void loadSessionsSnapshot()
  }, [])

  useEffect(() => {
    return sessionsClientService.subscribeToSessionsUpdates({
      onUpdate: (nextSnapshot) => {
        storeSnapshot(nextSnapshot)
        setErrorMessage('')
      },
    })
  }, [])

  useEffect(() => {
    return sessionsClientService.subscribeToSessionsFetched({
      onUpdate: (update) => {
        setSessionsFetchedAt(update.fetchedAt)
        setSessionsCycleRefreshIntervalMs(update.refreshIntervalMs)
      },
    })
  }, [])

  const sessions = snapshot?.sessions ?? []
  const layoutItems = useMemo(() => {
    return sessionPresentationService.resolveSessionLayout({ sessions })
  }, [sessions])
  const hasSnapshot = snapshot !== undefined
  const isEmpty = hasSnapshot && sessions.length === 0
  const displayedErrorMessage = resolveDisplayedErrorMessage({ fetchErrorMessage: errorMessage, snapshot })

  const renderSessionCard = (session: SessionInfo): ReactElement => {
    const sessionKey = sessionPresentationService.resolveSessionKey({ session })

    return (
      <SessionsSessionCard
        finishedAtMs={finishedAtBySessionId[session.sessionId]}
        isExpanded={expandedSessionKeys.has(sessionKey)}
        isRefreshing={refreshingSessionKeys.includes(sessionKey)}
        isSubagentsExpanded={expandedSubagentSessionKeys.has(sessionKey)}
        key={sessionKey}
        onFocus={handleFocusSession}
        onRefresh={handleRefreshSession}
        onToggle={handleToggleSession}
        onToggleSubagents={handleToggleSubagents}
        pulseMs={pulseMs}
        session={session}
      />
    )
  }

  return (
    <div className="sessions">
      <header className="sessions-header">
        <div>
          <h1 className="sessions-title">Sessions</h1>
          <p className="sessions-subtitle">{resolveSummaryLabel(sessions)}</p>
        </div>
        <div className="sessions-actions">
          <SessionsAutoRefreshStatus isPaused={isAutoRefreshPaused} />
          <SessionsAutoRefreshButton
            isPaused={isAutoRefreshPaused}
            onToggle={() => {
              void toggleAutoRefresh()
            }}
          />
          <SessionsRefreshButton
            label="Refresh sessions"
            onClick={() => {
              void loadSessions()
            }}
          />
          <SessionsSshHostsButton
            label="Manage SSH hosts"
            onClick={() => {
              setIsHostsOpen(true)
            }}
          />
          <SessionsSettingsButton
            label="Sessions settings"
            onClick={() => {
              setIsSettingsOpen(true)
            }}
          />
        </div>
      </header>
      <div className="sessions-legend">
        <span className="sessions-legend-item">
          <span className="session-status-dot is-busy" />
          Working
        </span>
        <span className="sessions-legend-item">
          <span className="session-status-dot is-waiting" />
          Waiting for input
        </span>
        <span className="sessions-legend-item">
          <span className="session-status-dot is-idle" />
          Idle
        </span>
      </div>
      {displayedErrorMessage !== '' && <p className="sessions-error">{displayedErrorMessage}</p>}
      {snapshot !== undefined && snapshot.unreachableHosts.length > 0 && (
        <p className="sessions-warning">{resolveHostErrorsLabel(snapshot.unreachableHosts)}</p>
      )}
      <main className="sessions-grid">
        {!hasSnapshot && displayedErrorMessage === '' && <p className="sessions-empty">Loading sessions…</p>}
        {!hasSnapshot && displayedErrorMessage !== '' && <p className="sessions-empty">Could not load sessions</p>}
        {isEmpty && <p className="sessions-empty">No active sessions</p>}
        {layoutItems.map((item) => {
          if (item.kind === 'session') {
            return renderSessionCard(item.session)
          }

          const { group } = item
          const isExpanded = expandedGroupKeys.has(group.key)
          const visibleSessions = sessionPresentationService.resolveVisibleGroupSessions({ group, isExpanded })

          return (
            <SessionsSessionGroup
              hostLabel={group.hostLabel}
              isExpanded={isExpanded}
              key={group.key}
              onToggle={() => {
                handleToggleGroup(group.key)
              }}
              path={group.cwd}
              status={sessionPresentationService.resolveSessionsStatus({ sessions: group.sessions })}
              summaryLabel={sessionPresentationService.resolveSessionGroupSummary({
                hiddenCount: group.sessions.length - visibleSessions.length,
                sessions: group.sessions,
              })}
              title={sessionPresentationService.resolveProjectLabel({ cwd: group.cwd })}
            >
              <>{visibleSessions.map(renderSessionCard)}</>
            </SessionsSessionGroup>
          )
        })}
      </main>
      <SessionsFocusSupportFooter />
      {isHostsOpen && (
        <SessionsSshHostsDialog
          onClose={() => {
            setIsHostsOpen(false)
          }}
          onSaved={() => {
            void loadSessionsSnapshot()
          }}
        />
      )}
      {isSettingsOpen && (
        <SessionsSettingsDialog
          onClose={() => {
            setIsSettingsOpen(false)
          }}
          onSaved={() => {
            void loadSessionsSettings()
            void loadSessionsSnapshot()
          }}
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
      <SessionsRefreshProgressBar
        cycleStartedAtMs={sessionsFetchedAt}
        isAutoRefreshPaused={isAutoRefreshPaused}
        refreshIntervalMs={sessionsCycleRefreshIntervalMs ?? refreshIntervalMs}
      />
    </div>
  )
}
