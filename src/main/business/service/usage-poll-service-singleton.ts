import { singletonPattern } from '@beecode/msh-util'

import { AppEventType } from '#src/main/business/enum/app-event-type-enum'
import { settingsRepoSingleton } from '#src/main/business/repo/settings-repo-singleton'
import { UsageSnapshotRepo } from '#src/main/business/repo/usage-snapshot-repo'
import { appEventBusSingleton } from '#src/main/business/service/app-event-bus-singleton'
import { ClaudeSystemAccessTokenService } from '#src/main/business/service/claude-system-access-token-service'
import { TriggerCommandService } from '#src/main/business/service/trigger-command-service'
import { UsageProviderClaude } from '#src/main/business/service/usage-provider/claude'
import { type UsageProvider } from '#src/main/business/service/usage-provider/index'
import { UsageProviderZai } from '#src/main/business/service/usage-provider/zai'
import { httpUtil } from '#src/main/util/http-util'
import { ClaudeAccessTokenSource } from '#src/shared/business/enum/claude-access-token-source-enum'
import { ProviderIdMapper } from '#src/shared/business/enum/provider-id-mapper-enum'
import { UsageActivityStatus } from '#src/shared/business/enum/usage-activity-status-enum'
import { type SettingsModel, type TrackerConfig } from '#src/shared/business/model/settings-model'
import { type TrackerTriggerResult } from '#src/shared/business/model/tracker-trigger-model'
import { type ProviderSnapshot, type UsageSnapshot, type UsageWindow } from '#src/shared/business/model/usage-model'
import { TrackerRefreshIntervalService } from '#src/shared/business/service/tracker-refresh-interval-service'
import { TrackerTriggerService } from '#src/shared/business/service/tracker-trigger-service'
import { constant } from '#src/shared/util/constant'
import { errorUtil } from '#src/shared/util/error-util'

export class _UsagePollService {
  protected _cycleRefreshIntervalMsByTrackerId = new Map<string, number>()
  protected _generationByTrackerId = new Map<string, number>()
  protected _isWindowVisible = false
  protected _nextPollAtByTrackerId = new Map<string, number>()
  protected _refreshingTrackerIds = new Set<string>()
  protected _settings: SettingsModel | undefined
  protected _snapshotByTrackerId = new Map<string, ProviderSnapshot>()
  protected _timerByTrackerId = new Map<string, NodeJS.Timeout>()
  protected _triggerErrorMessageByTrackerId = new Map<string, string>()
  protected _triggeringTrackerIds = new Set<string>()
  protected readonly _claudeSystemAccessTokenService = new ClaudeSystemAccessTokenService()
  protected readonly _providers: Record<ProviderIdMapper, UsageProvider> = {
    [ProviderIdMapper.CLAUDE]: new UsageProviderClaude(),
    [ProviderIdMapper.ZAI]: new UsageProviderZai(),
  }

  protected readonly _settingsRepo = settingsRepoSingleton()
  protected readonly _settingsSavedSubscription = appEventBusSingleton().subscribe({
    listener: () => {
      void this.restart().catch(() => {
        return undefined
      })
    },
    type: AppEventType.SETTINGS_SAVED,
  })

  protected readonly _snapshotRepo = new UsageSnapshotRepo()
  protected readonly _trackerRefreshIntervalService = new TrackerRefreshIntervalService()
  protected readonly _trackerTriggerService = new TrackerTriggerService()
  protected readonly _triggerCommandService = new TriggerCommandService()

  async start(): Promise<void> {
    this._settings = this._settingsRepo.fetch()

    await this._hydratePersistedSnapshots()

    if (!this._isPollingEnabled()) {
      return
    }

    await this._resumeTrackers()
  }

  async restart(): Promise<void> {
    this.stop()
    this._settings = this._settingsRepo.fetch()
    await this.refreshNow()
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
    return this._isWindowVisible || (this._settings?.isMobileServerEnabled ?? false)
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
      const triggerResult = await this._runTriggerCommand({
        command: this._trackerTriggerService.resolveCommand({ tracker }),
      })
      this._storeTriggerErrorMessage({ tracker, triggerResult })

      return triggerResult
    } finally {
      this._triggeringTrackerIds.delete(tracker.id)
      appEventBusSingleton().emit({ payload: this._buildSnapshot(), type: AppEventType.USAGE_SNAPSHOT })
    }
  }

  protected _runTriggerCommand(params: { command: string }): Promise<TrackerTriggerResult> {
    const { command } = params

    return this._triggerCommandService.run({ command, timeoutMs: constant.trackerTrigger.timeoutMs })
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

    const providerSnapshot = await this._pollTracker({ tracker })

    if (generation !== this._generationByTrackerId.get(tracker.id)) {
      return
    }

    this._snapshotByTrackerId.set(tracker.id, providerSnapshot)
    this._refreshingTrackerIds.delete(tracker.id)
    this._persistSnapshots()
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

  protected async _resumeTrackers(): Promise<void> {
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

    if (cycleStartedAt === undefined || this._calcResumeDelayMs({ cycleStartedAt, tracker }) <= 0) {
      await this.refreshTracker({ trackerId: tracker.id })

      return
    }

    this._scheduleTracker({ cycleStartedAt, tracker })
    appEventBusSingleton().emit({ payload: this._buildSnapshot(), type: AppEventType.USAGE_SNAPSHOT })
  }

  protected _calcResumeDelayMs(params: { cycleStartedAt: number; tracker: TrackerConfig }): number {
    const { cycleStartedAt, tracker } = params
    const refreshIntervalMs = this._trackerRefreshIntervalService.resolveActiveRefreshIntervalMs({
      evaluatedAt: cycleStartedAt,
      tracker,
    })

    return cycleStartedAt + refreshIntervalMs - Date.now()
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

  protected async _pollTracker(params: { tracker: TrackerConfig }): Promise<ProviderSnapshot> {
    const { tracker } = params

    try {
      const accessToken = await this._resolveAccessToken({ tracker })

      if (accessToken === '') {
        return {
          providerId: tracker.providerId,
          status: UsageActivityStatus.UNCONFIGURED,
          trackerId: tracker.id,
          trackerName: tracker.name,
        }
      }

      const usage = await this._fetchUsageWithTokenRefresh({ accessToken, tracker })

      return {
        fetchedAt: Date.now(),
        providerId: tracker.providerId,
        status: UsageActivityStatus.OK,
        trackerId: tracker.id,
        trackerName: tracker.name,
        usage,
      }
    } catch (error) {
      return {
        errorMessage: errorUtil.resolveMessage(error),
        providerId: tracker.providerId,
        status: UsageActivityStatus.ERROR,
        trackerId: tracker.id,
        trackerName: tracker.name,
      }
    }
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

      const refreshedAccessToken = await this._refreshClaudeSystemAccessToken({
        command: this._resolveClaudeTokenRefreshCommand({ tracker }),
      })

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

    return constant.claudeSystemAccessToken.cliTokenRefresh.defaultCommand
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

    this._scheduleTracker({ cycleStartedAt: Date.now(), tracker })
  }

  protected _scheduleTracker(params: { cycleStartedAt: number; tracker: TrackerConfig }): void {
    const { cycleStartedAt, tracker } = params
    this._cancelTrackerTimer({ trackerId: tracker.id })

    const refreshIntervalMs = this._trackerRefreshIntervalService.resolveActiveRefreshIntervalMs({
      evaluatedAt: cycleStartedAt,
      tracker,
    })
    const nextPollAt = cycleStartedAt + refreshIntervalMs
    const delayMs = Math.max(nextPollAt - Date.now(), 0)
    this._cycleRefreshIntervalMsByTrackerId.set(tracker.id, refreshIntervalMs)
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
