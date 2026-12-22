import { ObjectUtil, singletonPattern } from '@beecode/msh-util'

import { AppEventType } from '#src/main/business/enum/app-event-type-enum'
import { settingsRepoSingleton } from '#src/main/business/repo/settings-repo-singleton'
import { appEventBusSingleton } from '#src/main/business/service/app-event-bus-singleton'
import { SessionTranscriptService } from '#src/main/business/service/session-transcript-service'
import { sessionsServiceSingleton } from '#src/main/business/service/sessions/service-singleton'
import { sessionsSshServiceSingleton } from '#src/main/business/service/sessions/ssh-service-singleton'
import { constant } from '#src/main/util/constant'
import { SessionStatusMapper } from '#src/shared/business/enum/session-status-mapper-enum'
import { type SessionInfo, type SessionSnapshot } from '#src/shared/business/model/session-model'
import { type SettingsModel } from '#src/shared/business/model/settings-model'
import { errorUtil } from '#src/shared/util/error-util'

export class _SessionsPollService {
  protected _connectedDeviceCount = 0
  protected _idlePollCount = 0
  protected _isScreenLocked = false
  protected _isSystemSuspended = false
  protected _isWindowVisible = false
  protected _refreshInFlight: Promise<SessionSnapshot> | undefined
  protected _settings: SettingsModel | undefined
  protected _snapshot: SessionSnapshot | undefined
  protected _timer: NodeJS.Timeout | undefined
  protected readonly _mobileDevicesChangedSubscription = appEventBusSingleton().subscribe({
    listener: (devices) => {
      this._onMobileDevicesChanged({ connectedDeviceCount: devices.length })
    },
    type: AppEventType.MOBILE_DEVICES_CHANGED,
  })

  protected readonly _objectUtil = new ObjectUtil()
  protected readonly _sessionTranscriptService = new SessionTranscriptService()
  protected readonly _sessionsService = sessionsServiceSingleton()
  protected readonly _settingsRepo = settingsRepoSingleton()
  protected readonly _settingsSavedSubscription = appEventBusSingleton().subscribe({
    listener: (settings) => {
      void this._reconcileSettings({ settings }).catch(() => {
        return undefined
      })
    },
    type: AppEventType.SETTINGS_SAVED,
  })

  protected readonly _sshSessionsService = sessionsSshServiceSingleton()

  async start(): Promise<void> {
    this._settings = this._settingsRepo.fetch()

    if (!this._isPollingEnabled()) {
      return
    }

    await this._resumeAutoRefresh()
  }

  stop(): void {
    if (this._timer === undefined) {
      return
    }

    clearTimeout(this._timer)
    this._timer = undefined
  }

  setWindowVisibility(params: { isVisible: boolean }): void {
    const { isVisible } = params

    if (isVisible === this._isWindowVisible) {
      return
    }

    this._isWindowVisible = isVisible

    if (!isVisible && !this._isPollingEnabled()) {
      this.stop()

      return
    }

    if (isVisible) {
      this._idlePollCount = 0
      void this._resumeAutoRefresh()
    }
  }

  setScreenIsLocked(params: { isLocked: boolean }): void {
    const { isLocked } = params
    const isPollingEnabledBeforeChange = this._isPollingEnabled()
    this._isScreenLocked = isLocked
    const isPollingEnabledAfterChange = this._isPollingEnabled()

    if (isPollingEnabledBeforeChange === isPollingEnabledAfterChange) {
      return
    }

    if (isPollingEnabledAfterChange) {
      this._idlePollCount = 0
      void this._resumeAutoRefresh()

      return
    }

    this.stop()
  }

  handleSystemSuspend(): void {
    this._isSystemSuspended = true
    this.stop()
  }

  handleSystemResume(): void {
    this._idlePollCount = 0
    this._isSystemSuspended = false
    void this._resumeAutoRefresh()
  }

  async refreshNow(params: { isRemoteCacheSkipped?: boolean } = {}): Promise<SessionSnapshot> {
    this._idlePollCount = 0

    return await this._refreshSnapshotAndReschedule(params)
  }

  getSnapshot(): SessionSnapshot | undefined {
    return this._snapshot
  }

  protected _isPollingEnabled(): boolean {
    return (
      !this._isSystemSuspended && ((this._isWindowVisible && !this._isScreenLocked) || this._connectedDeviceCount > 0)
    )
  }

  protected _onMobileDevicesChanged(params: { connectedDeviceCount: number }): void {
    const { connectedDeviceCount } = params
    const isPollingEnabledBeforeChange = this._isPollingEnabled()
    this._connectedDeviceCount = connectedDeviceCount
    const isPollingEnabledAfterChange = this._isPollingEnabled()

    if (isPollingEnabledBeforeChange === isPollingEnabledAfterChange) {
      return
    }

    if (isPollingEnabledAfterChange) {
      this._idlePollCount = 0
      this._refreshSessionsOnDeviceConnect()

      return
    }

    this.stop()
  }

  protected _refreshSessionsOnDeviceConnect(): void {
    const settings = this._settings

    if (settings === undefined || settings.isSessionsAutoRefreshPaused) {
      return
    }

    void this.refreshNow().catch(() => {
      return undefined
    })
  }

  protected async _reconcileSettings(params: { settings: SettingsModel }): Promise<void> {
    const { settings } = params
    const previousSettings = this._settings
    this._settings = settings

    if (previousSettings === undefined) {
      return
    }

    if (!this._objectUtil.deepEqual(previousSettings.sshHosts, settings.sshHosts)) {
      this.stop()

      if (!this._isPollingEnabled()) {
        return
      }

      await this.refreshNow()

      return
    }

    if (
      previousSettings.sessionsRefreshIntervalMs !== settings.sessionsRefreshIntervalMs ||
      previousSettings.isSessionsAutoRefreshPaused !== settings.isSessionsAutoRefreshPaused
    ) {
      this.stop()
      await this._resumeAutoRefresh()

      return
    }
  }

  protected async _resumeAutoRefresh(): Promise<void> {
    if (!this._isPollingEnabled()) {
      return
    }

    const settings = this._settings

    if (settings === undefined || settings.isSessionsAutoRefreshPaused) {
      return
    }

    const resumeDelayMs = this._calcResumeDelayMs({ intervalMs: settings.sessionsRefreshIntervalMs })

    if (resumeDelayMs > 0) {
      this._scheduleNextRefresh({ delayMs: resumeDelayMs })

      return
    }

    await this.refreshNow()
  }

  protected _calcResumeDelayMs(params: { intervalMs: number }): number {
    const { intervalMs } = params
    const snapshot = this._snapshot

    if (snapshot === undefined) {
      return 0
    }

    const nextRefreshAt = snapshot.fetchedAt + intervalMs
    const resumeDelayMs = nextRefreshAt - Date.now()

    if (resumeDelayMs <= 0) {
      return 0
    }

    return resumeDelayMs
  }

  protected async _refreshSnapshot(params: { isRemoteCacheSkipped?: boolean }): Promise<SessionSnapshot> {
    const { isRemoteCacheSkipped } = params
    const settings = this._settings

    if (settings === undefined) {
      return { fetchedAt: Date.now(), sessions: [], unreachableHosts: [] }
    }

    try {
      const snapshot = await this._fetchSnapshot({ isRemoteCacheSkipped, settings })

      this._updateIdlePollCount({ sessions: snapshot.sessions })
      this._storeSnapshotAndEmitEvents({ snapshot })

      return snapshot
    } catch (error) {
      const snapshot = this._buildErrorSnapshot({ errorMessage: errorUtil.resolveMessage(error) })

      this._storeSnapshotAndEmitEvents({ snapshot })

      return snapshot
    }
  }

  protected _updateIdlePollCount(params: { sessions: SessionInfo[] }): void {
    const { sessions } = params

    if (this._hasActiveSession({ sessions })) {
      this._idlePollCount = 0

      return
    }

    this._idlePollCount += 1
  }

  protected _hasActiveSession(params: { sessions: SessionInfo[] }): boolean {
    const { sessions } = params

    return sessions.some((session) => {
      return session.status === SessionStatusMapper.BUSY || session.status === SessionStatusMapper.WAITING
    })
  }

  protected async _fetchSnapshot(params: {
    isRemoteCacheSkipped?: boolean
    settings: SettingsModel
  }): Promise<SessionSnapshot> {
    const { isRemoteCacheSkipped, settings } = params
    const [localSnapshot, remoteResults] = await Promise.all([
      this._sessionsService.listSessions(),
      this._sshSessionsService.listRemoteSessions({
        hosts: settings.sshHosts,
        isCacheSkipped: isRemoteCacheSkipped,
      }),
    ])
    const mergedSnapshot = this._sshSessionsService.mergeSessionSnapshots({ localSnapshot, remoteResults })
    const sessions = await this._sessionTranscriptService
      .enrichSessions({ sessions: mergedSnapshot.sessions })
      .catch(() => {
        return mergedSnapshot.sessions
      })

    return { ...mergedSnapshot, sessions }
  }

  protected _buildErrorSnapshot(params: { errorMessage: string }): SessionSnapshot {
    const { errorMessage } = params

    return {
      errorMessage,
      fetchedAt: Date.now(),
      sessions: this._snapshot?.sessions ?? [],
      unreachableHosts: this._snapshot?.unreachableHosts ?? [],
    }
  }

  protected _storeSnapshotAndEmitEvents(params: { snapshot: SessionSnapshot }): void {
    const { snapshot } = params
    const previousSnapshot = this._snapshot
    this._snapshot = snapshot

    if (previousSnapshot === undefined || !this._isSnapshotContentEqual({ previousSnapshot, snapshot })) {
      appEventBusSingleton().emit({ payload: snapshot, type: AppEventType.SESSIONS_SNAPSHOT })
    }

    appEventBusSingleton().emit({
      payload: { fetchedAt: snapshot.fetchedAt, refreshIntervalMs: this._resolveRefreshIntervalMs() },
      type: AppEventType.SESSIONS_FETCHED,
    })
  }

  protected _isSnapshotContentEqual(params: { previousSnapshot: SessionSnapshot; snapshot: SessionSnapshot }): boolean {
    const { previousSnapshot, snapshot } = params

    return this._objectUtil.deepEqual({ ...previousSnapshot, fetchedAt: snapshot.fetchedAt }, snapshot)
  }

  protected _resolveRefreshIntervalMs(): number {
    const baseIntervalMs = this._settings?.sessionsRefreshIntervalMs ?? 0

    if (this._idlePollCount < constant.sessionsRefreshBackoff.idlePollCount) {
      return baseIntervalMs
    }

    return Math.min(
      baseIntervalMs * constant.sessionsRefreshBackoff.intervalMultiplier,
      Math.max(baseIntervalMs, constant.sessionsRefreshBackoff.maxIntervalMs),
    )
  }

  protected _rescheduleAfterRefresh(): void {
    const settings = this._settings

    if (settings === undefined || settings.isSessionsAutoRefreshPaused) {
      return
    }

    if (!this._isPollingEnabled()) {
      return
    }

    this._scheduleNextRefresh({ delayMs: this._resolveRefreshIntervalMs() })
  }

  protected _scheduleNextRefresh(params: { delayMs: number }): void {
    const { delayMs } = params

    this.stop()

    this._timer = setTimeout(() => {
      void this._onRefreshTimer()
    }, delayMs)
  }

  protected async _refreshSnapshotAndReschedule(params: { isRemoteCacheSkipped?: boolean }): Promise<SessionSnapshot> {
    const { isRemoteCacheSkipped } = params
    const inFlightRefresh = this._refreshInFlight

    if (inFlightRefresh !== undefined) {
      return await inFlightRefresh
    }

    const refresh = this._refreshSnapshot({ isRemoteCacheSkipped }).finally(() => {
      this._refreshInFlight = undefined
    })

    this._refreshInFlight = refresh
    const snapshot = await refresh

    this._rescheduleAfterRefresh()

    return snapshot
  }

  protected async _onRefreshTimer(): Promise<void> {
    await this._refreshSnapshotAndReschedule({})
  }
}

export const sessionsPollServiceSingleton = singletonPattern(() => {
  return new _SessionsPollService()
})
