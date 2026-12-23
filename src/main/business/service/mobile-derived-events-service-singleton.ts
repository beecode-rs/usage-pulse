import { singletonPattern } from '@beecode/msh-util'

import { AppEventType } from '#src/main/business/enum/app-event-type-enum'
import { appEventBusSingleton } from '#src/main/business/service/app-event-bus-singleton'
import { sessionsPollServiceSingleton } from '#src/main/business/service/sessions/poll-service-singleton'
import { constant } from '#src/main/util/constant'
import { SessionStatusMapper } from '#src/shared/business/enum/session-status-mapper-enum'
import { UsageActivityStatus } from '#src/shared/business/enum/usage-activity-status-enum'
import { UsageSeverityLevel } from '#src/shared/business/enum/usage-severity-level-enum'
import { UsageWarningReasonMapper } from '#src/shared/business/enum/usage-warning-reason-mapper-enum'
import { type UsageWarning } from '#src/shared/business/model/mobile-api-model'
import { type SessionInfo, type SessionSnapshot } from '#src/shared/business/model/session-model'
import { type ProviderSnapshot, type UsageSnapshot } from '#src/shared/business/model/usage-model'
import { sessionStatusTransitionService } from '#src/shared/business/service/session-status-transition-service'
import { usageSeverityLevelService } from '#src/shared/business/service/usage-severity-level-service'

export class _MobileDerivedEventsService {
  protected _previousSessionsSnapshot: SessionSnapshot | undefined
  protected _previousSeverityByWindowKey = new Map<string, UsageSeverityLevel>()
  protected _previousStatusByTrackerId = new Map<string, UsageActivityStatus>()
  protected _previousUsedPercentByWindowKey = new Map<string, number>()
  protected _subscriptions: { unsubscribe: () => void }[] = []

  constructor(
    protected readonly _params: {
      resolveCurrentSessionsSnapshot: () => SessionSnapshot | undefined
    } = { resolveCurrentSessionsSnapshot: () => sessionsPollServiceSingleton().getSnapshot() },
  ) {}

  start(): void {
    this.stop()
    this._seedPreviousSessionsSnapshot()
    this._subscriptions = [
      appEventBusSingleton().subscribe({
        listener: (snapshot) => {
          this._onSessionsSnapshot({ snapshot })
        },
        type: AppEventType.SESSIONS_SNAPSHOT,
      }),
      appEventBusSingleton().subscribe({
        listener: (snapshot) => {
          this._onUsageSnapshot({ snapshot })
        },
        type: AppEventType.USAGE_SNAPSHOT,
      }),
    ]
  }

  stop(): void {
    this._subscriptions.forEach((subscription) => {
      subscription.unsubscribe()
    })
    this._subscriptions = []
    this._previousSessionsSnapshot = undefined
    this._previousSeverityByWindowKey = new Map()
    this._previousStatusByTrackerId = new Map()
    this._previousUsedPercentByWindowKey = new Map()
  }

  protected _seedPreviousSessionsSnapshot(): void {
    this._previousSessionsSnapshot = this._params.resolveCurrentSessionsSnapshot()
  }

  protected _onSessionsSnapshot(params: { snapshot: SessionSnapshot }): void {
    const { snapshot } = params
    const previousSessions = this._previousSessionsSnapshot?.sessions
    const finishedSessionIds = this._resolveFinishedSessionIds({ currentSessions: snapshot.sessions, previousSessions })
    const newlyWaitingSessionIds = sessionStatusTransitionService.resolveNewlyStatusSessionIds({
      currentSessions: snapshot.sessions,
      previousSessions,
      status: SessionStatusMapper.WAITING,
    })

    this._previousSessionsSnapshot = snapshot

    this._emitSessionEvents({
      sessionIds: finishedSessionIds,
      sessions: snapshot.sessions,
      type: AppEventType.SESSION_FINISHED,
    })
    this._emitSessionEvents({
      sessionIds: newlyWaitingSessionIds,
      sessions: snapshot.sessions,
      type: AppEventType.SESSION_WAITING,
    })
  }

  protected _resolveFinishedSessionIds(params: {
    currentSessions: SessionInfo[]
    previousSessions?: SessionInfo[]
  }): string[] {
    const { currentSessions, previousSessions } = params
    const busyToIdleSessionIds = sessionStatusTransitionService.resolveStatusTransitionSessionIds({
      currentSessions,
      fromStatus: SessionStatusMapper.BUSY,
      previousSessions,
      toStatus: SessionStatusMapper.IDLE,
    })
    const waitingToIdleSessionIds = sessionStatusTransitionService.resolveStatusTransitionSessionIds({
      currentSessions,
      fromStatus: SessionStatusMapper.WAITING,
      previousSessions,
      toStatus: SessionStatusMapper.IDLE,
    })

    return [...new Set([...busyToIdleSessionIds, ...waitingToIdleSessionIds])]
  }

  protected _emitSessionEvents(params: {
    sessionIds: string[]
    sessions: SessionInfo[]
    type: AppEventType.SESSION_FINISHED | AppEventType.SESSION_WAITING
  }): void {
    const { sessionIds, sessions, type } = params
    sessionIds.forEach((sessionId) => {
      const session = sessions.find((candidate) => {
        return candidate.sessionId === sessionId
      })

      if (session === undefined) {
        return
      }

      appEventBusSingleton().emit({ payload: session, type })
    })
  }

  protected _onUsageSnapshot(params: { snapshot: UsageSnapshot }): void {
    const { snapshot } = params
    snapshot.providers.forEach((provider) => {
      this._processProviderErrorTransition({ provider })
      this._processProviderWindowLevels({ provider })
      this._processProviderWindowResets({ provider })
    })
  }

  protected _processProviderErrorTransition(params: { provider: ProviderSnapshot }): void {
    const { provider } = params
    const previousStatus = this._previousStatusByTrackerId.get(provider.trackerId)

    this._previousStatusByTrackerId.set(provider.trackerId, provider.status)

    if (provider.status !== UsageActivityStatus.ERROR) {
      return
    }

    if (previousStatus === undefined || previousStatus === UsageActivityStatus.ERROR) {
      return
    }

    const warning: UsageWarning = {
      reason: UsageWarningReasonMapper.PROVIDER_ERROR,
      trackerId: provider.trackerId,
      trackerName: provider.trackerName,
    }

    if (provider.errorMessage !== undefined) {
      warning.errorMessage = provider.errorMessage
    }

    appEventBusSingleton().emit({ payload: warning, type: AppEventType.USAGE_WARNING })
  }

  protected _processProviderWindowLevels(params: { provider: ProviderSnapshot }): void {
    const { provider } = params
    const usageWindows = provider.usage ?? []

    usageWindows.forEach((window) => {
      const level = usageSeverityLevelService.resolveSeverityLevel({ usedPercent: window.usedPercent })
      const previousLevel = this._previousSeverityByWindowKey.get(`${provider.trackerId}:${window.label}`)

      this._previousSeverityByWindowKey.set(`${provider.trackerId}:${window.label}`, level)

      if (
        previousLevel === undefined ||
        constant.usageSeverityLevelRank[level] <= constant.usageSeverityLevelRank[previousLevel]
      ) {
        return
      }

      if (level !== UsageSeverityLevel.HIGH_USAGE && level !== UsageSeverityLevel.LIMIT_REACHED) {
        return
      }

      appEventBusSingleton().emit({
        payload: {
          reason: this._resolvePercentWarningReason({ level }),
          trackerId: provider.trackerId,
          trackerName: provider.trackerName,
          usedPercent: window.usedPercent,
          windowLabel: window.label,
        },
        type: AppEventType.USAGE_WARNING,
      })
    })
  }

  protected _processProviderWindowResets(params: { provider: ProviderSnapshot }): void {
    const { provider } = params
    const usageWindows = provider.usage ?? []

    usageWindows.forEach((window) => {
      const windowKey = `${provider.trackerId}:${window.label}`
      const previousUsedPercent = this._previousUsedPercentByWindowKey.get(windowKey)

      this._previousUsedPercentByWindowKey.set(windowKey, window.usedPercent)

      if (previousUsedPercent === undefined || window.usedPercent >= previousUsedPercent) {
        return
      }

      appEventBusSingleton().emit({
        payload: {
          reason: UsageWarningReasonMapper.USAGE_RESET,
          trackerId: provider.trackerId,
          trackerName: provider.trackerName,
          usedPercent: window.usedPercent,
          windowLabel: window.label,
        },
        type: AppEventType.USAGE_WARNING,
      })
    })
  }

  protected _resolvePercentWarningReason(params: { level: UsageSeverityLevel }): UsageWarningReasonMapper {
    const { level } = params
    if (level === UsageSeverityLevel.LIMIT_REACHED) {
      return UsageWarningReasonMapper.LIMIT_REACHED
    }

    return UsageWarningReasonMapper.HIGH_USAGE
  }
}

export const mobileDerivedEventsServiceSingleton = singletonPattern(() => {
  return new _MobileDerivedEventsService()
})
