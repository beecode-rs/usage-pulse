import { ObjectUtil, singletonPattern } from '@beecode/msh-util'

import { AppEventType } from '#src/main/business/enum/app-event-type-enum'
import { settingsRepoSingleton } from '#src/main/business/repo/settings-repo-singleton'
import { UsageSnapshotRepo } from '#src/main/business/repo/usage-snapshot-repo'
import { appEventBusSingleton } from '#src/main/business/service/app-event-bus-singleton'
import { ClaudeSystemAccessTokenService } from '#src/main/business/service/claude-system-access-token-service'
import { UsageProviderClaude } from '#src/main/business/service/usage-provider/claude'
import { type UsageProvider } from '#src/main/business/service/usage-provider/index'
import { UsageProviderZai } from '#src/main/business/service/usage-provider/zai'
import { constant } from '#src/main/util/constant'
import { httpUtil } from '#src/main/util/http-util'
import { ClaudeAccessTokenSource } from '#src/shared/business/enum/claude-access-token-source-enum'
import { ProviderIdMapper } from '#src/shared/business/enum/provider-id-mapper-enum'
import { UsageActivityStatus } from '#src/shared/business/enum/usage-activity-status-enum'
import { type SettingsModel, type TrackerConfig } from '#src/shared/business/model/settings-model'
import { type TrackerTriggerResult } from '#src/shared/business/model/tracker-trigger-model'
import { type ProviderSnapshot, type UsageSnapshot, type UsageWindow } from '#src/shared/business/model/usage-model'
import { TrackerRefreshIntervalService } from '#src/shared/business/service/tracker-refresh-interval-service'
import { TrackerTriggerService } from '#src/shared/business/service/tracker-trigger-service'
import { constant as sharedConstant } from '#src/shared/util/constant'
import { errorUtil } from '#src/shared/util/error-util'

export type TrackerPollResult = {
  error: unknown
  snapshot: ProviderSnapshot
}

class AccessTokenPollError extends Error {
  constructor(cause: unknown) {
    super(errorUtil.resolveMessage(cause))
  }
}

export class _UsagePollService {
  protected _connectedDeviceCount = 0
  protected _cycleRefreshIntervalMsByTrackerId = new Map<string, number>()
  protected _generationByTrackerId = new Map<string, number>()
  protected _isScreenLocked = false
  protected _isSystemSuspended = false
  protected _isWindowVisible = false
  protected _nextPollAtByTrackerId = new Map<string, number>()
  protected _refreshingTrackerIds = new Set<string>()
  protected _settings: SettingsModel | undefined
  protected _snapshotByTrackerId = new Map<string, ProviderSnapshot>()
  protected _timerByTrackerId = new Map<string, NodeJS.Timeout>()
  protected _transientFailureCountByTrackerId = new Map<string, number>()
  protected _triggerErrorMessageByTrackerId = new Map<string, string>()
  protected _triggeringTrackerIds = new Set<string>()
  protected readonly _claudeSystemAccessTokenService = new ClaudeSystemAccessTokenService()
  protected readonly _mobileDevicesChangedSubscription = appEventBusSingleton().subscribe({
    listener: (devices) => {
      this._onMobileDevicesChanged({ connectedDeviceCount: devices.length })
    },
    type: AppEventType.MOBILE_DEVICES_CHANGED,
  })

  protected readonly _objectUtil = new ObjectUtil()
  protected readonly _providers: Record<ProviderIdMapper, UsageProvider> = {
    [ProviderIdMapper.CLAUDE]: new UsageProviderClaude(),
    [ProviderIdMapper.ZAI]: new UsageProviderZai(),
  }

  protected readonly _settingsRepo = settingsRepoSingleton()
  protected readonly _settingsSavedSubscription = appEventBusSingleton().subscribe({
    listener: (settings) => {
      void this._reconcileSettings({ settings }).catch(() => {
        return undefined
      })
    },
    type: AppEventType.SETTINGS_SAVED,
  })

  protected readonly _snapshotRepo = new UsageSnapshotRepo()
  protected readonly _trackerRefreshIntervalService = new TrackerRefreshIntervalService()
  protected readonly _trackerTriggerService = new TrackerTriggerService()

  async start(): Promise<void> {
    this._settings = this._settingsRepo.fetch()

    await this._hydratePersistedSnapshots()

    if (!this._isPollingEnabled()) {
      return
    }

    await this._resumeTrackers()
  }

  stop(): void {
    this._timerByTrackerId.forEach((timer) => {
      clearTimeout(timer)
    })
    this._timerByTrackerId.clear()
    this._nextPollAtByTrackerId.clear()
    this._cycleRefreshIntervalMsByTrackerId.clear()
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
      void this._resumeTrackers()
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
      void this._resumeTrackers()

      return
    }

    this.stop()
  }

  handleSystemSuspend(): void {
    this._isSystemSuspended = true
    this.stop()
  }

  handleSystemResume(): void {
    this._isSystemSuspended = false
    void this._resumeTrackers()
  }

  async refreshNow(): Promise<void> {
    const settings = this._settings

    if (settings === undefined) {
      return
    }

    await Promise.all(
      settings.trackers
        .filter((tracker) => {
          return !tracker.isAutoRefreshPaused
        })
        .map((tracker) => {
          return this.refreshTracker({ trackerId: tracker.id })
        }),
    )
  }

  async refreshTracker(params: { trackerId: string }): Promise<void> {
    const { trackerId } = params
    const tracker = this._resolveTracker({ trackerId })

    if (tracker === undefined) {
      return
    }

    this._cancelTrackerTimer({ trackerId: tracker.id })

    await this._pollTrackerOnce({ tracker })
  }

  async triggerTracker(params: { trackerId: string }): Promise<TrackerTriggerResult | undefined> {
    const { trackerId } = params
    const tracker = this._resolveTracker({ trackerId })

    if (tracker === undefined || this._triggeringTrackerIds.has(tracker.id)) {
      return undefined
    }

    const triggerResult = await this._runTrackerTrigger({ tracker })

    if (triggerResult.exitCode === 0) {
      await this.refreshTracker({ trackerId: tracker.id })
    }

    return triggerResult
  }

  async setTrackerPaused(params: { isAutoRefreshPaused: boolean; trackerId: string }): Promise<SettingsModel> {
    const { isAutoRefreshPaused, trackerId } = params
    const settings = this._settingsRepo.fetch().withTrackerPaused({ isAutoRefreshPaused, trackerId })

    await this._settingsRepo.save({ settings })

    return settings
  }

  getSnapshot(): UsageSnapshot {
    return this._buildSnapshot()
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
      void this._resumeTrackers()

      return
    }

    this.stop()
  }

  protected _resolveTracker(params: { trackerId: string }): TrackerConfig | undefined {
    const { trackerId } = params
    const settings = this._settings

    if (settings === undefined) {
      return undefined
    }

    return settings.trackers.find((tracker) => {
      return tracker.id === trackerId
    })
  }

  protected async _runTrackerTrigger(params: { tracker: TrackerConfig }): Promise<TrackerTriggerResult> {
    const { tracker } = params
    this._triggerErrorMessageByTrackerId.delete(tracker.id)
    this._triggeringTrackerIds.add(tracker.id)
    appEventBusSingleton().emit({ payload: this._buildSnapshot(), type: AppEventType.USAGE_SNAPSHOT })

    try {
      const triggerResult = await this._runProviderTrigger({ tracker })
      this._storeTriggerErrorMessage({ tracker, triggerResult })

      return triggerResult
    } finally {
      this._triggeringTrackerIds.delete(tracker.id)
      appEventBusSingleton().emit({ payload: this._buildSnapshot(), type: AppEventType.USAGE_SNAPSHOT })
    }
  }

  protected _runProviderTrigger(params: { tracker: TrackerConfig }): Promise<TrackerTriggerResult> {
    const { tracker } = params

    return this._providers[tracker.providerId].triggerWindow({ tracker })
  }

  protected _storeTriggerErrorMessage(params: { tracker: TrackerConfig; triggerResult: TrackerTriggerResult }): void {
    const { tracker, triggerResult } = params
    const triggerErrorMessage = this._trackerTriggerService.resolveErrorMessage({ triggerResult })

    if (triggerErrorMessage === '') {
      return
    }

    this._triggerErrorMessageByTrackerId.set(tracker.id, triggerErrorMessage)
  }

  protected async _pollTrackerOnce(params: { tracker: TrackerConfig }): Promise<void> {
    const { tracker } = params
    const generation = this._beginTrackerPoll({ trackerId: tracker.id })
    this._refreshingTrackerIds.add(tracker.id)
    appEventBusSingleton().emit({ payload: this._buildSnapshot(), type: AppEventType.USAGE_SNAPSHOT })

    const pollResult = await this._pollTracker({ tracker })

    if (generation !== this._generationByTrackerId.get(tracker.id)) {
      return
    }

    this._snapshotByTrackerId.set(tracker.id, pollResult.snapshot)
    this._refreshingTrackerIds.delete(tracker.id)
    this._persistSnapshots()
    this._updateTransientFailureCount({ error: pollResult.error, trackerId: tracker.id })
    this._rescheduleTrackerAfterPoll({ trackerId: tracker.id })
    appEventBusSingleton().emit({ payload: this._buildSnapshot(), type: AppEventType.USAGE_SNAPSHOT })
  }

  protected _beginTrackerPoll(params: { trackerId: string }): number {
    const { trackerId } = params
    const nextGeneration = (this._generationByTrackerId.get(trackerId) ?? 0) + 1
    this._generationByTrackerId.set(trackerId, nextGeneration)

    return nextGeneration
  }

  protected _buildPersistedSnapshotsByTrackerId(): Record<string, ProviderSnapshot> {
    const settings = this._settings

    if (settings === undefined) {
      return {}
    }

    return settings.trackers.reduce<Record<string, ProviderSnapshot>>((snapshotsByTrackerId, tracker) => {
      const snapshot = this._snapshotByTrackerId.get(tracker.id)

      if (snapshot?.status === UsageActivityStatus.OK) {
        snapshotsByTrackerId[tracker.id] = {
          fetchedAt: snapshot.fetchedAt,
          providerId: snapshot.providerId,
          status: UsageActivityStatus.OK,
          trackerId: snapshot.trackerId,
          trackerName: snapshot.trackerName,
          usage: snapshot.usage,
        }
      }

      return snapshotsByTrackerId
    }, {})
  }

  protected async _hydratePersistedSnapshots(): Promise<void> {
    const persistedSnapshotsByTrackerId = await this._snapshotRepo.load()
    const settings = this._settings

    if (settings === undefined) {
      return
    }

    settings.trackers.forEach((tracker) => {
      const persistedSnapshot = persistedSnapshotsByTrackerId[tracker.id]

      if (persistedSnapshot !== undefined) {
        this._snapshotByTrackerId.set(tracker.id, persistedSnapshot)
      }
    })
  }

  protected async _reconcileSettings(params: { settings: SettingsModel }): Promise<void> {
    const { settings } = params
    const previousSettings = this._settings
    this._settings = settings

    if (previousSettings === undefined) {
      return
    }

    this._cancelRemovedTrackerTimers({
      nextTrackers: settings.trackers,
      previousTrackers: previousSettings.trackers,
    })

    await Promise.all(
      settings.trackers.map((tracker) => {
        return this._reconcileTracker({
          previousTracker: previousSettings.trackers.find((candidate) => {
            return candidate.id === tracker.id
          }),
          tracker,
        })
      }),
    )
  }

  protected async _reconcileTracker(params: {
    previousTracker: TrackerConfig | undefined
    tracker: TrackerConfig
  }): Promise<void> {
    const { previousTracker, tracker } = params

    if (previousTracker !== undefined && this._objectUtil.deepEqual(previousTracker, tracker)) {
      return
    }

    this._cancelTrackerTimer({ trackerId: tracker.id })

    if (!this._isPollingEnabled()) {
      return
    }

    if (
      previousTracker !== undefined &&
      this._isTrackerSchedulingChangeOnly({ nextTracker: tracker, previousTracker })
    ) {
      await this._resumeTracker({ tracker })

      return
    }

    await this.refreshTracker({ trackerId: tracker.id })
  }

  protected _isTrackerSchedulingChangeOnly(params: {
    nextTracker: TrackerConfig
    previousTracker: TrackerConfig
  }): boolean {
    const { nextTracker, previousTracker } = params

    return this._objectUtil.deepEqual(
      {
        ...previousTracker,
        isAutoRefreshPaused: nextTracker.isAutoRefreshPaused,
        offHoursRefreshIntervalMs: nextTracker.offHoursRefreshIntervalMs,
        workHoursEndMs: nextTracker.workHoursEndMs,
        workHoursRefreshIntervalMs: nextTracker.workHoursRefreshIntervalMs,
        workHoursStartMs: nextTracker.workHoursStartMs,
      },
      nextTracker,
    )
  }

  protected _cancelRemovedTrackerTimers(params: {
    nextTrackers: TrackerConfig[]
    previousTrackers: TrackerConfig[]
  }): void {
    const { nextTrackers, previousTrackers } = params

    previousTrackers.forEach((previousTracker) => {
      const isTrackerRemoved = nextTrackers.every((tracker) => {
        return tracker.id !== previousTracker.id
      })

      if (isTrackerRemoved) {
        this._transientFailureCountByTrackerId.delete(previousTracker.id)
        this._cancelTrackerTimer({ trackerId: previousTracker.id })
      }
    })
  }

  protected async _resumeTrackers(): Promise<void> {
    if (!this._isPollingEnabled()) {
      return
    }

    const settings = this._settings

    if (settings === undefined) {
      return
    }

    await Promise.all(
      settings.trackers.map((tracker) => {
        return this._resumeTracker({ tracker })
      }),
    )
  }

  protected async _resumeTracker(params: { tracker: TrackerConfig }): Promise<void> {
    const { tracker } = params
    if (tracker.isAutoRefreshPaused) {
      return
    }

    const cycleStartedAt = this._snapshotByTrackerId.get(tracker.id)?.fetchedAt

    if (cycleStartedAt === undefined || this._resolveNextPollAt({ cycleStartedAt, tracker }) <= Date.now()) {
      await this.refreshTracker({ trackerId: tracker.id })

      return
    }

    this._scheduleTracker({ cycleStartedAt, tracker })
    appEventBusSingleton().emit({ payload: this._buildSnapshot(), type: AppEventType.USAGE_SNAPSHOT })
  }

  protected _resolveNextPollAt(params: {
    cycleStartedAt: number
    nextPollDelayMs?: number
    tracker: TrackerConfig
  }): number {
    const { cycleStartedAt, nextPollDelayMs, tracker } = params
    const refreshIntervalMs = this._trackerRefreshIntervalService.resolveActiveRefreshIntervalMs({
      evaluatedAt: cycleStartedAt,
      tracker,
    })
    const periodicPollAt = cycleStartedAt + (nextPollDelayMs ?? refreshIntervalMs)
    const resetPollAt = this._resolveFiveHourResetPollAt({ trackerId: tracker.id })

    if (resetPollAt === undefined || resetPollAt <= cycleStartedAt) {
      return periodicPollAt
    }

    return Math.min(periodicPollAt, resetPollAt)
  }

  protected _resolveFiveHourResetPollAt(params: { trackerId: string }): number | undefined {
    const { trackerId } = params
    const fiveHourWindow = this._snapshotByTrackerId.get(trackerId)?.usage?.find((usageWindow) => {
      return usageWindow.windowMs === sharedConstant.fiveHourWindowMs
    })

    if (fiveHourWindow?.resetAt === undefined) {
      return undefined
    }

    return fiveHourWindow.resetAt + constant.usagePoll.fiveHourResetPollDelayMs
  }

  protected _persistSnapshots(): void {
    void this._snapshotRepo.save({ snapshotsByTrackerId: this._buildPersistedSnapshotsByTrackerId() }).catch(() => {
      return undefined
    })
  }

  protected _buildSnapshot(): UsageSnapshot {
    const settings = this._settings

    if (settings === undefined) {
      return { providers: [] }
    }

    return {
      providers: settings.trackers.map((tracker) => {
        return this._resolveTrackerSnapshot({ tracker })
      }),
    }
  }

  protected _resolveTrackerSnapshot(params: { tracker: TrackerConfig }): ProviderSnapshot {
    const { tracker } = params
    const nextRefreshAt = this._resolveTrackerNextRefreshAt({ tracker })
    const refreshIntervalMs = this._resolveTrackerRefreshIntervalMs({ tracker })
    const existingSnapshot = this._snapshotByTrackerId.get(tracker.id)

    if (existingSnapshot !== undefined) {
      return {
        ...existingSnapshot,
        isAutoRefreshPaused: tracker.isAutoRefreshPaused,
        isRefreshing: this._refreshingTrackerIds.has(tracker.id),
        isTriggering: this._triggeringTrackerIds.has(tracker.id),
        nextRefreshAt,
        refreshIntervalMs,
        triggerErrorMessage: this._triggerErrorMessageByTrackerId.get(tracker.id),
      }
    }

    return {
      isAutoRefreshPaused: tracker.isAutoRefreshPaused,
      isRefreshing: this._refreshingTrackerIds.has(tracker.id),
      isTriggering: this._triggeringTrackerIds.has(tracker.id),
      nextRefreshAt,
      providerId: tracker.providerId,
      refreshIntervalMs,
      status: UsageActivityStatus.PENDING,
      trackerId: tracker.id,
      trackerName: tracker.name,
      triggerErrorMessage: this._triggerErrorMessageByTrackerId.get(tracker.id),
    }
  }

  protected _resolveTrackerRefreshIntervalMs(params: { tracker: TrackerConfig }): number {
    const { tracker } = params
    const cycleRefreshIntervalMs = this._cycleRefreshIntervalMsByTrackerId.get(tracker.id)

    if (cycleRefreshIntervalMs !== undefined) {
      return cycleRefreshIntervalMs
    }

    return this._trackerRefreshIntervalService.resolveActiveRefreshIntervalMs({ evaluatedAt: Date.now(), tracker })
  }

  protected _resolveTrackerNextRefreshAt(params: { tracker: TrackerConfig }): number | undefined {
    const { tracker } = params
    if (tracker.isAutoRefreshPaused) {
      return undefined
    }

    return this._nextPollAtByTrackerId.get(tracker.id)
  }

  protected async _pollTracker(params: { tracker: TrackerConfig }): Promise<TrackerPollResult> {
    const { tracker } = params

    try {
      let accessToken: string

      try {
        accessToken = await this._resolveAccessToken({ tracker })
      } catch (error) {
        throw new AccessTokenPollError(error)
      }

      if (accessToken === '') {
        return {
          error: undefined,
          snapshot: {
            providerId: tracker.providerId,
            status: UsageActivityStatus.UNCONFIGURED,
            trackerId: tracker.id,
            trackerName: tracker.name,
          },
        }
      }

      const usage = await this._fetchUsageWithTokenRefresh({ accessToken, tracker })

      return {
        error: undefined,
        snapshot: {
          fetchedAt: Date.now(),
          providerId: tracker.providerId,
          status: UsageActivityStatus.OK,
          trackerId: tracker.id,
          trackerName: tracker.name,
          usage,
        },
      }
    } catch (error) {
      return {
        error,
        snapshot: {
          errorMessage: errorUtil.resolveMessage(error),
          providerId: tracker.providerId,
          status: UsageActivityStatus.ERROR,
          trackerId: tracker.id,
          trackerName: tracker.name,
        },
      }
    }
  }

  protected _updateTransientFailureCount(params: { error: unknown; trackerId: string }): void {
    const { error, trackerId } = params

    if (this._resolveTracker({ trackerId }) === undefined) {
      return
    }

    if (this._isTransientPollError({ error })) {
      this._transientFailureCountByTrackerId.set(
        trackerId,
        (this._transientFailureCountByTrackerId.get(trackerId) ?? 0) + 1,
      )

      return
    }

    this._transientFailureCountByTrackerId.delete(trackerId)
  }

  protected _isTransientPollError(params: { error: unknown }): boolean {
    const { error } = params

    if (error === undefined || error instanceof AccessTokenPollError) {
      return false
    }

    const errorStatus = httpUtil.resolveErrorStatus(error)

    if (errorStatus === undefined) {
      return true
    }

    if (errorStatus >= constant.usagePoll.transientRetryMinStatus) {
      return true
    }

    return constant.usagePoll.transientRetryStatuses.includes(errorStatus)
  }

  protected _resolveTransientRetryDelayMs(params: { trackerId: string }): number | undefined {
    const { trackerId } = params
    const transientFailureCount = this._transientFailureCountByTrackerId.get(trackerId) ?? 0

    if (transientFailureCount === 0 || transientFailureCount > constant.usagePoll.transientRetryDelaysMs.length) {
      return undefined
    }

    return constant.usagePoll.transientRetryDelaysMs[transientFailureCount - 1]
  }

  protected async _fetchUsageWithTokenRefresh(params: {
    accessToken: string
    tracker: TrackerConfig
  }): Promise<UsageWindow[]> {
    const { accessToken, tracker } = params
    const provider = this._providers[tracker.providerId]

    try {
      return await provider.fetchUsage({ accessToken })
    } catch (error) {
      if (!this._isEligibleForClaudeTokenRefresh({ error, tracker })) {
        throw error
      }

      let refreshedAccessToken: string

      try {
        refreshedAccessToken = await this._refreshClaudeSystemAccessToken({
          command: this._resolveClaudeTokenRefreshCommand({ tracker }),
        })
      } catch (refreshError) {
        throw new AccessTokenPollError(refreshError)
      }

      return await provider.fetchUsage({ accessToken: refreshedAccessToken })
    }
  }

  protected _isEligibleForClaudeTokenRefresh(params: { error: unknown; tracker: TrackerConfig }): boolean {
    const { error, tracker } = params

    if (
      tracker.providerId === ProviderIdMapper.CLAUDE &&
      tracker.accessTokenSource === ClaudeAccessTokenSource.SYSTEM &&
      tracker.isAccessTokenRefreshEnabled
    ) {
      return httpUtil.resolveErrorStatus(error) === 401
    }

    return false
  }

  protected _resolveClaudeTokenRefreshCommand(params: { tracker: TrackerConfig }): string {
    const { tracker } = params

    if (tracker.providerId === ProviderIdMapper.CLAUDE && tracker.accessTokenRefreshCommand !== '') {
      return tracker.accessTokenRefreshCommand
    }

    return sharedConstant.claudeSystemAccessToken.cliTokenRefresh.defaultCommand
  }

  protected async _refreshClaudeSystemAccessToken(params: { command: string }): Promise<string> {
    const { command } = params

    return await this._claudeSystemAccessTokenService.refreshAccessToken({ command })
  }

  protected async _resolveAccessToken(params: { tracker: TrackerConfig }): Promise<string> {
    const { tracker } = params
    if (
      tracker.providerId === ProviderIdMapper.CLAUDE &&
      tracker.accessTokenSource === ClaudeAccessTokenSource.SYSTEM
    ) {
      return await this._claudeSystemAccessTokenService.resolveAccessToken()
    }

    return tracker.accessToken
  }

  protected _rescheduleTrackerAfterPoll(params: { trackerId: string }): void {
    const { trackerId } = params
    if (!this._isPollingEnabled()) {
      return
    }

    const tracker = this._resolveTracker({ trackerId })

    if (tracker === undefined || tracker.isAutoRefreshPaused) {
      return
    }

    this._scheduleTracker({
      cycleStartedAt: Date.now(),
      nextPollDelayMs: this._resolveTransientRetryDelayMs({ trackerId }),
      tracker,
    })
  }

  protected _scheduleTracker(params: {
    cycleStartedAt: number
    nextPollDelayMs?: number
    tracker: TrackerConfig
  }): void {
    const { cycleStartedAt, nextPollDelayMs, tracker } = params
    this._cancelTrackerTimer({ trackerId: tracker.id })

    const nextPollAt = this._resolveNextPollAt({ cycleStartedAt, nextPollDelayMs, tracker })
    const delayMs = Math.max(nextPollAt - Date.now(), 0)
    this._cycleRefreshIntervalMsByTrackerId.set(tracker.id, nextPollAt - cycleStartedAt)
    this._nextPollAtByTrackerId.set(tracker.id, nextPollAt)

    const timer = setTimeout(() => {
      void this._onTrackerTimer({ tracker })
    }, delayMs)

    this._timerByTrackerId.set(tracker.id, timer)
  }

  protected async _onTrackerTimer(params: { tracker: TrackerConfig }): Promise<void> {
    const { tracker } = params
    this._cancelTrackerTimer({ trackerId: tracker.id })

    await this._pollTrackerOnce({ tracker })
  }

  protected _cancelTrackerTimer(params: { trackerId: string }): void {
    const { trackerId } = params
    const timer = this._timerByTrackerId.get(trackerId)

    this._cycleRefreshIntervalMsByTrackerId.delete(trackerId)
    this._nextPollAtByTrackerId.delete(trackerId)

    if (timer === undefined) {
      return
    }

    clearTimeout(timer)
    this._timerByTrackerId.delete(trackerId)
  }
}

export const usagePollServiceSingleton = singletonPattern(() => {
  return new _UsagePollService()
})
