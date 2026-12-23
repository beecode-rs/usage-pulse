import { vi } from 'vitest'

vi.mock('electron', () => ({ app: { getPath: (): string => '/tmp' } }))

import { AppEventType } from '#src/main/business/enum/app-event-type-enum'
import { settingsRepoSingleton } from '#src/main/business/repo/settings-repo-singleton'
import { appEventBusSingleton } from '#src/main/business/service/app-event-bus-singleton'
import { type TrackerPollResult, _UsagePollService } from '#src/main/business/service/usage-poll-service-singleton'
import { type UsageProvider } from '#src/main/business/service/usage-provider/index'
import { ClaudeAccessTokenSource } from '#src/shared/business/enum/claude-access-token-source-enum'
import { ProviderIdMapper } from '#src/shared/business/enum/provider-id-mapper-enum'
import { UsageActivityStatus } from '#src/shared/business/enum/usage-activity-status-enum'
import { type MobileConnectedDevice } from '#src/shared/business/model/mobile-api-model'
import { type SettingsData, SettingsModel, type TrackerConfig } from '#src/shared/business/model/settings-model'
import { type TrackerTriggerResult } from '#src/shared/business/model/tracker-trigger-model'
import { type ProviderSnapshot, type UsageWindow } from '#src/shared/business/model/usage-model'
import { constant } from '#src/shared/util/constant'
import { errorUtil } from '#src/shared/util/error-util'

class ProbeUsagePollService extends _UsagePollService {
  protected _pollCount = 0
  protected _pollCountByTrackerId = new Map<string, number>()

  readPollCount(): number {
    return this._pollCount
  }

  readPollCountByTrackerId(params: { trackerId: string }): number {
    const { trackerId } = params

    return this._pollCountByTrackerId.get(trackerId) ?? 0
  }

  // Every scenario shares the real singleton event bus, so the instance must
  // stop listening before a later scenario emits its own device-count events.
  disposeSubscriptions(): void {
    this._mobileDevicesChangedSubscription.unsubscribe()
    this._settingsSavedSubscription.unsubscribe()
  }

  protected override _hydratePersistedSnapshots(): Promise<void> {
    return Promise.resolve(undefined)
  }

  protected override _persistSnapshots(): void {
    return undefined
  }

  protected override _pollTracker(params: { tracker: TrackerConfig }): Promise<TrackerPollResult> {
    const { tracker } = params
    this._pollCount += 1
    this._pollCountByTrackerId.set(tracker.id, (this._pollCountByTrackerId.get(tracker.id) ?? 0) + 1)

    return Promise.resolve({
      error: undefined,
      snapshot: {
        fetchedAt: Date.now(),
        providerId: tracker.providerId,
        status: UsageActivityStatus.OK,
        trackerId: tracker.id,
        trackerName: tracker.name,
        usage: [],
      },
    })
  }
}

// Stages the poll outcome (a network error with no status, an HTTP status
// error, or success) so the transient retry terms can drive every branch of
// the failure count and the retry schedule.
class StagedPollErrorProbeUsagePollService extends _UsagePollService {
  protected _pollCount = 0
  protected _pollCountByTrackerId = new Map<string, number>()
  protected _stagedError: { status?: number } | undefined

  readPollCount(): number {
    return this._pollCount
  }

  readPollCountByTrackerId(params: { trackerId: string }): number {
    const { trackerId } = params

    return this._pollCountByTrackerId.get(trackerId) ?? 0
  }

  disposeSubscriptions(): void {
    this._mobileDevicesChangedSubscription.unsubscribe()
    this._settingsSavedSubscription.unsubscribe()
  }

  stageHttpStatusError(params: { status: number }): void {
    this._stagedError = { status: params.status }
  }

  stageNetworkError(): void {
    this._stagedError = {}
  }

  stageSuccess(): void {
    this._stagedError = undefined
  }

  protected override _hydratePersistedSnapshots(): Promise<void> {
    return Promise.resolve(undefined)
  }

  protected override _persistSnapshots(): void {
    return undefined
  }

  protected override _pollTracker(params: { tracker: TrackerConfig }): Promise<TrackerPollResult> {
    const { tracker } = params
    this._pollCount += 1
    this._pollCountByTrackerId.set(tracker.id, (this._pollCountByTrackerId.get(tracker.id) ?? 0) + 1)

    if (this._stagedError === undefined) {
      return Promise.resolve({
        error: undefined,
        snapshot: {
          fetchedAt: Date.now(),
          providerId: tracker.providerId,
          status: UsageActivityStatus.OK,
          trackerId: tracker.id,
          trackerName: tracker.name,
          usage: [],
        },
      })
    }

    const stagedStatus = this._stagedError.status
    const error = this._resolveStagedError({ stagedStatus })

    return Promise.resolve({
      error,
      snapshot: {
        errorMessage: error.message,
        providerId: tracker.providerId,
        status: UsageActivityStatus.ERROR,
        trackerId: tracker.id,
        trackerName: tracker.name,
      },
    })
  }

  protected _resolveStagedError(params: { stagedStatus: number | undefined }): Error {
    const { stagedStatus } = params

    if (stagedStatus === undefined) {
      return new Error('scenario network failure')
    }

    return Object.assign(new Error(`request failed with status ${String(stagedStatus)}`), { status: stagedStatus })
  }
}

// Drives the production _pollTracker (the real token resolution, token
// refresh and provider fetch) while counting the polls, so the token and
// provider error classifications run through the wrapping and the transient
// checks of the real code.
class TokenAndProviderErrorProbeUsagePollService extends _UsagePollService {
  protected _pollCount = 0
  protected _pollCountByTrackerId = new Map<string, number>()

  readPollCount(): number {
    return this._pollCount
  }

  readPollCountByTrackerId(params: { trackerId: string }): number {
    const { trackerId } = params

    return this._pollCountByTrackerId.get(trackerId) ?? 0
  }

  disposeSubscriptions(): void {
    this._mobileDevicesChangedSubscription.unsubscribe()
    this._settingsSavedSubscription.unsubscribe()
  }

  stageAccessTokenResolveError(params: { errorMessage: string }): void {
    vi.spyOn(this._claudeSystemAccessTokenService, 'resolveAccessToken').mockRejectedValue(
      new Error(params.errorMessage),
    )
  }

  stageAccessTokenResolved(params: { accessToken: string }): void {
    vi.spyOn(this._claudeSystemAccessTokenService, 'resolveAccessToken').mockResolvedValue(params.accessToken)
  }

  stageTokenRefreshError(params: { errorMessage: string }): void {
    vi.spyOn(this._claudeSystemAccessTokenService, 'refreshAccessToken').mockRejectedValue(
      new Error(params.errorMessage),
    )
  }

  useProvider(params: { provider: UsageProvider; providerId: ProviderIdMapper }): void {
    this._providers[params.providerId] = params.provider
  }

  protected override _hydratePersistedSnapshots(): Promise<void> {
    return Promise.resolve(undefined)
  }

  protected override _persistSnapshots(): void {
    return undefined
  }

  protected override _pollTracker(params: { tracker: TrackerConfig }): Promise<TrackerPollResult> {
    const { tracker } = params
    this._pollCount += 1
    this._pollCountByTrackerId.set(tracker.id, (this._pollCountByTrackerId.get(tracker.id) ?? 0) + 1)

    return super._pollTracker({ tracker })
  }
}

// A provider whose fetch fails without an HTTP status, like a network layer
// failure.
class NetworkErrorUsageProvider implements UsageProvider {
  fetchUsage(): Promise<UsageWindow[]> {
    return Promise.reject(new Error('scenario provider network failure'))
  }

  getProviderId(): ProviderIdMapper {
    return ProviderIdMapper.ZAI
  }

  triggerWindow(): Promise<TrackerTriggerResult> {
    return Promise.resolve({ durationMs: 0, exitCode: 0, isTimedOut: false, output: '' })
  }
}

class StubClaudeUsageProvider implements UsageProvider {
  fetchCallsCount = 0
  firstCallErrorStatus: number | undefined
  lastAccessToken = ''

  constructor(params: { firstCallErrorStatus?: number }) {
    this.firstCallErrorStatus = params.firstCallErrorStatus
  }

  fetchUsage(params: { accessToken: string }): Promise<UsageWindow[]> {
    const { accessToken } = params
    this.fetchCallsCount += 1
    this.lastAccessToken = accessToken

    if (this.fetchCallsCount === 1 && this.firstCallErrorStatus !== undefined) {
      return Promise.reject(this._resolveFirstCallError())
    }

    return Promise.resolve([{ label: '5-hour window', usedPercent: 12.5, windowMs: constant.fiveHourWindowMs }])
  }

  getProviderId(): ProviderIdMapper {
    return ProviderIdMapper.CLAUDE
  }

  triggerWindow(): Promise<TrackerTriggerResult> {
    return Promise.resolve({ durationMs: 0, exitCode: 0, isTimedOut: false, output: '' })
  }

  protected _resolveFirstCallError(): Error {
    return Object.assign(new Error(`request failed with status ${String(this.firstCallErrorStatus)} Unauthorized`), {
      status: this.firstCallErrorStatus,
    })
  }
}

class TokenRefreshProbeService extends _UsagePollService {
  isRefreshCalled = false
  refreshCommandUsed = ''

  constructor(params: { provider: UsageProvider }) {
    super()
    this._providers[ProviderIdMapper.CLAUDE] = params.provider
  }

  disposeSubscriptions(): void {
    this._mobileDevicesChangedSubscription.unsubscribe()
    this._settingsSavedSubscription.unsubscribe()
  }

  async fetchUsageWithTokenRefresh(params: { accessToken: string; tracker: TrackerConfig }): Promise<UsageWindow[]> {
    return await this._fetchUsageWithTokenRefresh(params)
  }

  protected override _refreshClaudeSystemAccessToken(params: { command: string }): Promise<string> {
    const { command } = params
    this.isRefreshCalled = true
    this.refreshCommandUsed = command

    return Promise.resolve('refreshed-access-token')
  }
}

class TriggerProbeUsagePollService extends ProbeUsagePollService {
  readonly emittedIsTriggering: boolean[] = []
  readonly emittedTriggerErrorMessages: (string | undefined)[] = []
  readonly triggeredTrackerIds: string[] = []
  triggerExitCode = 0
  triggerIsTimedOut = false
  triggerOutput = ''
  observationSubscription: { unsubscribe: () => void } | undefined

  startObserving(): void {
    this.observationSubscription = appEventBusSingleton().subscribe({
      listener: (snapshot) => {
        const provider = snapshot.providers[0]

        if (provider === undefined) {
          return
        }

        this.emittedIsTriggering.push(provider.isTriggering ?? false)
        this.emittedTriggerErrorMessages.push(provider.triggerErrorMessage)
      },
      type: AppEventType.USAGE_SNAPSHOT,
    })
  }

  stopObserving(): void {
    this.observationSubscription?.unsubscribe()
  }

  protected override _runProviderTrigger(params: { tracker: TrackerConfig }): Promise<TrackerTriggerResult> {
    const { tracker } = params
    this.triggeredTrackerIds.push(tracker.id)

    return Promise.resolve({
      durationMs: 0,
      exitCode: this.triggerExitCode,
      isTimedOut: this.triggerIsTimedOut,
      output: this.triggerOutput,
    })
  }
}

const resolveClaudeTracker = (params: {
  accessTokenRefreshCommand: string
  accessTokenSource: ClaudeAccessTokenSource
  isAccessTokenRefreshEnabled: boolean
}): TrackerConfig => {
  const { accessTokenRefreshCommand, accessTokenSource, isAccessTokenRefreshEnabled } = params

  return {
    accessToken: '',
    accessTokenRefreshCommand,
    accessTokenSource,
    id: 'scenario-claude-tracker',
    isAccessTokenRefreshEnabled,
    isAutoRefreshPaused: false,
    name: 'Scenario Claude',
    offHoursRefreshIntervalMs: 60_000,
    providerId: ProviderIdMapper.CLAUDE,
    triggerModel: 'haiku',
    triggerPrompt: 'what is your name, only name',
    workHoursEndMs: constant.trackerWorkHours.default.endMs,
    workHoursRefreshIntervalMs: 60_000,
    workHoursStartMs: constant.trackerWorkHours.default.startMs,
  }
}

// A single Claude system-token tracker with the scenario interval, for the
// token and provider error classifications.
const resolveClaudeScenarioSettings = (params: { intervalMs: number }): SettingsModel => {
  const { intervalMs } = params
  const baseTracker = resolveClaudeTracker({
    accessTokenRefreshCommand: 'claude -p ping --model haiku',
    accessTokenSource: ClaudeAccessTokenSource.SYSTEM,
    isAccessTokenRefreshEnabled: true,
  })

  return new SettingsModel({
    settings: {
      ...new SettingsModel(),
      trackers: [
        {
          ...baseTracker,
          offHoursRefreshIntervalMs: intervalMs,
          workHoursRefreshIntervalMs: intervalMs,
        },
      ],
    },
  })
}

const resolveScenarioSettings = (params: { intervalMs: number }): SettingsModel => {
  const { intervalMs } = params

  return new SettingsModel({
    settings: {
      ...new SettingsModel(),
      isMobileServerEnabled: false,
      trackers: [
        {
          accessToken: 'scenario-access-token',
          id: 'scenario-tracker',
          isAutoRefreshPaused: false,
          name: 'Scenario Tracker',
          offHoursRefreshIntervalMs: intervalMs,
          providerId: ProviderIdMapper.ZAI,
          triggerModel: 'glm-5.3-flash',
          triggerPrompt: 'what is your name, only name',
          workHoursEndMs: constant.trackerWorkHours.default.endMs,
          workHoursRefreshIntervalMs: intervalMs,
          workHoursStartMs: constant.trackerWorkHours.default.startMs,
        },
      ],
    },
  })
}

const runPollScenario = async (params: {
  intervalMs: number
  run: (params: { service: ProbeUsagePollService; settings: SettingsModel }) => Promise<number[]>
}): Promise<number[]> => {
  const { intervalMs, run } = params
  const settings = resolveScenarioSettings({ intervalMs })
  const fetchSpy = vi.spyOn(settingsRepoSingleton(), 'fetch').mockReturnValue(settings)
  vi.useFakeTimers()
  const service = new ProbeUsagePollService()

  try {
    return await run({ service, settings })
  } finally {
    service.disposeSubscriptions()
    service.stop()
    fetchSpy.mockRestore()
    vi.useRealTimers()
  }
}

const flushAsyncWork = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(0)
}

const emitConnectedDevices = (params: { count: number }): void => {
  const { count } = params
  const devices = Array.from({ length: count }, (_element: unknown, deviceIndex: number): MobileConnectedDevice => {
    return {
      address: `127.0.0.1:${String(deviceIndex)}`,
      connectedAt: 1,
      id: `scenario-device-${String(deviceIndex)}`,
      userAgent: 'scenario-user-agent',
    }
  })

  appEventBusSingleton().emit({ payload: devices, type: AppEventType.MOBILE_DEVICES_CHANGED })
}

// Saves travel through the real bus event, which is the production path the
// settings repo save and the renderer settings screen both take.
const emitSettingsSaved = (params: { settings: SettingsModel }): void => {
  const { settings } = params
  appEventBusSingleton().emit({ payload: settings, type: AppEventType.SETTINGS_SAVED })
}

const resolveNextSettings = (params: { settings: SettingsModel; update: Partial<SettingsData> }): SettingsModel => {
  const { settings, update } = params

  return new SettingsModel({ settings: { ...settings, ...update } })
}

const runTriggerScenario = async <RESULT>(params: {
  run: (params: { service: TriggerProbeUsagePollService }) => Promise<RESULT>
}): Promise<RESULT> => {
  const { run } = params
  const settings = resolveScenarioSettings({ intervalMs: 1000 })
  const fetchSpy = vi.spyOn(settingsRepoSingleton(), 'fetch').mockReturnValue(settings)
  const service = new TriggerProbeUsagePollService()
  service.startObserving()

  try {
    await service.start()

    return await run({ service })
  } finally {
    service.stopObserving()
    service.disposeSubscriptions()
    service.stop()
    fetchSpy.mockRestore()
  }
}

const advanceScenarioMs = async (params: { ms: number }): Promise<void> => {
  const { ms } = params
  await vi.advanceTimersByTimeAsync(ms)
}

const resolveLocalTimeAtMs = (params: { hour: number; minute?: number }): number => {
  const { hour, minute = 0 } = params

  return new Date(2026, 0, 5, hour, minute, 0).getTime()
}

const resolveWorkHoursScenarioSettings = (params: {
  offHoursIntervalMs: number
  workHoursIntervalMs: number
}): SettingsModel => {
  const { offHoursIntervalMs, workHoursIntervalMs } = params
  const settings = resolveScenarioSettings({ intervalMs: workHoursIntervalMs })

  return new SettingsModel({
    settings: {
      ...settings,
      trackers: settings.trackers.map((tracker) => {
        return { ...tracker, offHoursRefreshIntervalMs: offHoursIntervalMs }
      }),
    },
  })
}

// Two trackers driven by one scenario: one whose last cycle is stale and one
// fetched recently, so a device-connect resume polls one at once and schedules
// the other for the remainder of its interval.
const resolveDeviceResumeScenarioSettings = (params: { intervalMs: number }): SettingsModel => {
  const { intervalMs } = params
  const [baseTracker] = resolveScenarioSettings({ intervalMs }).trackers

  if (baseTracker === undefined) {
    throw new Error('scenario settings must provide a base tracker')
  }

  return new SettingsModel({
    settings: {
      ...new SettingsModel(),
      isMobileServerEnabled: false,
      trackers: [
        { ...baseTracker, id: 'scenario-stale-tracker', name: 'Scenario Stale Tracker' },
        { ...baseTracker, id: 'scenario-fresh-tracker', name: 'Scenario Fresh Tracker' },
      ],
    },
  })
}

// Three trackers for the system-resume scenario: a stale one, a fresh one and
// a paused one, so one resume exercises all three paths of _resumeTracker.
const resolveSystemResumeScenarioSettings = (params: { intervalMs: number }): SettingsModel => {
  const { intervalMs } = params
  const [baseTracker] = resolveScenarioSettings({ intervalMs }).trackers

  if (baseTracker === undefined) {
    throw new Error('scenario settings must provide a base tracker')
  }

  return new SettingsModel({
    settings: {
      ...new SettingsModel(),
      isMobileServerEnabled: false,
      trackers: [
        { ...baseTracker, id: 'scenario-fresh-tracker', name: 'Scenario Fresh Tracker' },
        { ...baseTracker, id: 'scenario-paused-tracker', isAutoRefreshPaused: true, name: 'Scenario Paused Tracker' },
        { ...baseTracker, id: 'scenario-stale-tracker', name: 'Scenario Stale Tracker' },
      ],
    },
  })
}

// Two trackers (a and b) for the settings-save reconcile scenarios: every
// mutation targets tracker a while tracker b must stay untouched.
const resolveTrackerMutationScenarioSettings = (params: { intervalMs: number }): SettingsModel => {
  const { intervalMs } = params
  const [baseTracker] = resolveScenarioSettings({ intervalMs }).trackers

  if (baseTracker === undefined) {
    throw new Error('scenario settings must provide a base tracker')
  }

  return new SettingsModel({
    settings: {
      ...new SettingsModel(),
      isMobileServerEnabled: false,
      trackers: [
        { ...baseTracker, id: 'scenario-tracker-a', name: 'Scenario Tracker A' },
        { ...baseTracker, id: 'scenario-tracker-b', name: 'Scenario Tracker B' },
      ],
    },
  })
}

const applyTrackerMutation = (params: {
  mutation: { kind: string; newIntervalMs?: number }
  trackers: TrackerConfig[]
}): TrackerConfig[] => {
  const { mutation, trackers } = params
  const { kind, newIntervalMs = 1000 } = mutation
  const [trackerA, trackerB] = trackers

  if (trackerA === undefined || trackerB === undefined) {
    throw new Error('scenario settings must provide two trackers')
  }

  switch (kind) {
    case 'accessToken': {
      return [{ ...trackerA, accessToken: 'next-scenario-access-token' }, trackerB]
    }

    case 'add': {
      return [trackerA, trackerB, { ...trackerA, id: 'scenario-tracker-c', name: 'Scenario Tracker C' }]
    }

    case 'interval': {
      return [
        {
          ...trackerA,
          offHoursRefreshIntervalMs: newIntervalMs,
          workHoursRefreshIntervalMs: newIntervalMs,
        },
        trackerB,
      ]
    }

    case 'pause': {
      return [{ ...trackerA, isAutoRefreshPaused: true }, trackerB]
    }

    case 'remove': {
      return [trackerB]
    }

    default: {
      return [trackerA, trackerB]
    }
  }
}

const resolvePollCheckpoint = (params: {
  service: ProbeUsagePollService
}): { pollCount: number; refreshIntervalMs: number | undefined } => {
  const { service } = params

  return {
    pollCount: service.readPollCount(),
    refreshIntervalMs: service.getSnapshot().providers[0]?.refreshIntervalMs,
  }
}

class SeededSnapshotUsagePollService extends ProbeUsagePollService {
  seedSnapshot(params: { fetchedAt: number; trackerId?: string }): void {
    const { fetchedAt, trackerId = 'scenario-tracker' } = params
    this._snapshotByTrackerId.set(trackerId, {
      fetchedAt,
      providerId: ProviderIdMapper.ZAI,
      status: UsageActivityStatus.OK,
      trackerId,
      trackerName: 'Scenario Tracker',
      usage: [],
    })
  }
}

// Every poll reports the same 5-hour reset time, also after it passed, like a
// provider that is late to open the next window.
class FiveHourResetProbeUsagePollService extends SeededSnapshotUsagePollService {
  protected readonly _resetAt: number

  constructor(params: { resetAt: number }) {
    super()
    this._resetAt = params.resetAt
  }

  protected override async _pollTracker(params: { tracker: TrackerConfig }): Promise<TrackerPollResult> {
    const pollResult = await super._pollTracker(params)

    return { ...pollResult, snapshot: { ...pollResult.snapshot, usage: this._resolveUsage() } }
  }

  override seedSnapshot(params: { fetchedAt: number }): void {
    super.seedSnapshot(params)
    const snapshot = this._snapshotByTrackerId.get('scenario-tracker')

    if (snapshot !== undefined) {
      this._snapshotByTrackerId.set('scenario-tracker', { ...snapshot, usage: this._resolveUsage() })
    }
  }

  protected _resolveUsage(): UsageWindow[] {
    return [
      {
        label: '5-hour window',
        resetAt: this._resetAt,
        usedPercent: 98,
        windowMs: constant.fiveHourWindowMs,
      },
    ]
  }
}

export const usagePollServiceContractHarness = {
  async accessTokenErrorPollCounts(params: { intervalMs: number }): Promise<{
    errorMessage: string
    pollCounts: number[]
  }> {
    const { intervalMs } = params
    const settings = resolveClaudeScenarioSettings({ intervalMs })
    const fetchSpy = vi.spyOn(settingsRepoSingleton(), 'fetch').mockReturnValue(settings)
    vi.useFakeTimers()
    const service = new TokenAndProviderErrorProbeUsagePollService()

    try {
      service.stageAccessTokenResolveError({ errorMessage: 'scenario access token unavailable' })
      emitConnectedDevices({ count: 1 })
      await service.start()
      const afterStart = service.readPollCount()
      const errorMessage = service.getSnapshot().providers[0]?.errorMessage ?? ''

      await advanceScenarioMs({ ms: intervalMs - 1 })
      const beforeInterval = service.readPollCount()

      await advanceScenarioMs({ ms: 1 })
      const afterInterval = service.readPollCount()

      return { errorMessage, pollCounts: [afterStart, beforeInterval, afterInterval] }
    } finally {
      service.disposeSubscriptions()
      service.stop()
      fetchSpy.mockRestore()
      vi.useRealTimers()
    }
  },

  async claudeTokenRefreshFallbackOutcome(params: {
    accessTokenRefreshCommand: string
    accessTokenSource: ClaudeAccessTokenSource
    firstCallErrorStatus?: number
    isAccessTokenRefreshEnabled?: boolean
  }): Promise<{
    fetchCallsCount: number
    isRefreshCalled: boolean
    lastAccessToken: string
    outcomeErrorMessage: string
    refreshCommandUsed: string
  }> {
    const { accessTokenRefreshCommand, accessTokenSource, firstCallErrorStatus, isAccessTokenRefreshEnabled } = params
    const provider = new StubClaudeUsageProvider({ firstCallErrorStatus })
    const service = new TokenRefreshProbeService({ provider })
    const tracker = resolveClaudeTracker({
      accessTokenRefreshCommand,
      accessTokenSource,
      isAccessTokenRefreshEnabled: isAccessTokenRefreshEnabled ?? false,
    })

    try {
      const outcome = await service.fetchUsageWithTokenRefresh({ accessToken: 'stale-access-token', tracker }).then(
        () => {
          return { outcomeErrorMessage: '' }
        },
        (error: unknown) => {
          return { outcomeErrorMessage: errorUtil.resolveMessage(error) }
        },
      )

      return {
        fetchCallsCount: provider.fetchCallsCount,
        isRefreshCalled: service.isRefreshCalled,
        lastAccessToken: provider.lastAccessToken,
        outcomeErrorMessage: outcome.outcomeErrorMessage,
        refreshCommandUsed: service.refreshCommandUsed,
      }
    } finally {
      service.disposeSubscriptions()
    }
  },

  async disabledPollingRetryPollCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params
    const settings = resolveScenarioSettings({ intervalMs })
    const fetchSpy = vi.spyOn(settingsRepoSingleton(), 'fetch').mockReturnValue(settings)
    vi.useFakeTimers()
    const service = new StagedPollErrorProbeUsagePollService()

    try {
      // The connect-triggered poll is still in flight when the last device
      // leaves: the poll completes but the disabled gate arms no retry timer,
      // so nothing fires even after a minute.
      await service.start()
      service.stageNetworkError()
      emitConnectedDevices({ count: 1 })
      const afterConnectWhileInFlight = service.readPollCount()

      emitConnectedDevices({ count: 0 })
      await flushAsyncWork()
      const afterDisabledCompletion = service.readPollCount()

      await advanceScenarioMs({ ms: 60_000 })
      const afterAdvance = service.readPollCount()

      return [afterConnectWhileInFlight, afterDisabledCompletion, afterAdvance]
    } finally {
      service.disposeSubscriptions()
      service.stop()
      fetchSpy.mockRestore()
      vi.useRealTimers()
    }
  },

  async firstDeviceConnectResumePollCounts(params: {
    freshTrackerAgeMs: number
    intervalMs: number
    staleTrackerAgeMs: number
  }): Promise<{ freshPollCount: number; stalePollCount: number }[]> {
    const { freshTrackerAgeMs, intervalMs, staleTrackerAgeMs } = params
    const settings = resolveDeviceResumeScenarioSettings({ intervalMs })
    const fetchSpy = vi.spyOn(settingsRepoSingleton(), 'fetch').mockReturnValue(settings)
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)
    const service = new SeededSnapshotUsagePollService()
    service.seedSnapshot({ fetchedAt: 1_000_000 - staleTrackerAgeMs, trackerId: 'scenario-stale-tracker' })
    service.seedSnapshot({ fetchedAt: 1_000_000 - freshTrackerAgeMs, trackerId: 'scenario-fresh-tracker' })

    const readCheckpoint = (): { freshPollCount: number; stalePollCount: number } => {
      return {
        freshPollCount: service.readPollCountByTrackerId({ trackerId: 'scenario-fresh-tracker' }),
        stalePollCount: service.readPollCountByTrackerId({ trackerId: 'scenario-stale-tracker' }),
      }
    }

    try {
      await service.start()
      const afterStart = readCheckpoint()

      emitConnectedDevices({ count: 1 })
      await flushAsyncWork()
      const afterFirstDevice = readCheckpoint()

      await advanceScenarioMs({ ms: intervalMs - freshTrackerAgeMs })
      const afterFreshRemainder = readCheckpoint()

      await advanceScenarioMs({ ms: freshTrackerAgeMs })
      const afterFullInterval = readCheckpoint()

      return [afterStart, afterFirstDevice, afterFreshRemainder, afterFullInterval]
    } finally {
      service.disposeSubscriptions()
      service.stop()
      fetchSpy.mockRestore()
      vi.useRealTimers()
    }
  },

  async fiveHourResetPollTimes(params: {
    advanceMs: number
    intervalMs: number
    resetInMs: number
    seededAgeMs?: number
  }): Promise<{ pollTimesMs: number[]; reportedIntervalMs: number }> {
    const { advanceMs, intervalMs, resetInMs, seededAgeMs } = params
    const startedAt = 100_000_000
    const settings = resolveScenarioSettings({ intervalMs })
    const fetchSpy = vi.spyOn(settingsRepoSingleton(), 'fetch').mockReturnValue(settings)
    vi.useFakeTimers()
    vi.setSystemTime(startedAt)
    const service = new FiveHourResetProbeUsagePollService({ resetAt: startedAt + resetInMs })
    const pollTimes = new Set<number>()
    const observation = appEventBusSingleton().subscribe({
      listener: (snapshot) => {
        if (snapshot.providers[0]?.isRefreshing === true) {
          pollTimes.add(Date.now() - startedAt)
        }
      },
      type: AppEventType.USAGE_SNAPSHOT,
    })

    try {
      if (seededAgeMs !== undefined) {
        service.seedSnapshot({ fetchedAt: startedAt - seededAgeMs })
      }

      emitConnectedDevices({ count: 1 })
      await service.start()
      const reportedIntervalMs = service.getSnapshot().providers[0]?.refreshIntervalMs ?? -1
      await advanceScenarioMs({ ms: advanceMs })

      return { pollTimesMs: [...pollTimes], reportedIntervalMs }
    } finally {
      observation.unsubscribe()
      service.disposeSubscriptions()
      service.stop()
      fetchSpy.mockRestore()
      vi.useRealTimers()
    }
  },

  async lastDeviceDisconnectHiddenPollCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params

    return await runPollScenario({
      intervalMs,
      run: async ({ service }) => {
        emitConnectedDevices({ count: 1 })
        await service.start()
        const afterConnectedStart = service.readPollCount()

        await advanceScenarioMs({ ms: intervalMs })
        const afterFirstInterval = service.readPollCount()

        emitConnectedDevices({ count: 0 })
        await advanceScenarioMs({ ms: intervalMs * 2 })
        const afterDisconnectAdvance = service.readPollCount()

        return [afterConnectedStart, afterFirstInterval, afterDisconnectAdvance]
      },
    })
  },

  async nonTransientStatusPollCounts(params: { intervalMs: number; status: number }): Promise<number[]> {
    const { intervalMs, status } = params
    const settings = resolveScenarioSettings({ intervalMs })
    const fetchSpy = vi.spyOn(settingsRepoSingleton(), 'fetch').mockReturnValue(settings)
    vi.useFakeTimers()
    const service = new StagedPollErrorProbeUsagePollService()

    try {
      service.stageHttpStatusError({ status })
      emitConnectedDevices({ count: 1 })
      await service.start()
      const afterStart = service.readPollCount()

      await advanceScenarioMs({ ms: intervalMs - 1 })
      const beforeInterval = service.readPollCount()

      await advanceScenarioMs({ ms: 1 })
      const afterInterval = service.readPollCount()

      return [afterStart, beforeInterval, afterInterval]
    } finally {
      service.disposeSubscriptions()
      service.stop()
      fetchSpy.mockRestore()
      vi.useRealTimers()
    }
  },

  async pausedTrackerRetryPollCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params
    const settings = resolveScenarioSettings({ intervalMs })
    const fetchSpy = vi.spyOn(settingsRepoSingleton(), 'fetch').mockReturnValue(settings)
    vi.useFakeTimers()
    const service = new StagedPollErrorProbeUsagePollService()

    try {
      // The first poll fails transiently (a 30 s retry would be armed), then a
      // save pauses the tracker: the retry timer is cancelled and the paused
      // resume arms nothing, so no poll happens even after a minute.
      service.stageNetworkError()
      emitConnectedDevices({ count: 1 })
      await service.start()
      const afterStart = service.readPollCount()

      emitSettingsSaved({
        settings: resolveNextSettings({
          settings,
          update: {
            trackers: settings.trackers.map((tracker) => {
              return { ...tracker, isAutoRefreshPaused: true }
            }),
          },
        }),
      })
      await flushAsyncWork()
      const afterPauseSave = service.readPollCount()

      await advanceScenarioMs({ ms: 60_000 })
      const afterAdvance = service.readPollCount()

      return [afterStart, afterPauseSave, afterAdvance]
    } finally {
      service.disposeSubscriptions()
      service.stop()
      fetchSpy.mockRestore()
      vi.useRealTimers()
    }
  },

  async providerNetworkErrorPollCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params
    const settings = resolveScenarioSettings({ intervalMs })
    const fetchSpy = vi.spyOn(settingsRepoSingleton(), 'fetch').mockReturnValue(settings)
    vi.useFakeTimers()
    const service = new TokenAndProviderErrorProbeUsagePollService()

    try {
      service.useProvider({ provider: new NetworkErrorUsageProvider(), providerId: ProviderIdMapper.ZAI })
      emitConnectedDevices({ count: 1 })
      await service.start()
      const afterStart = service.readPollCount()

      await advanceScenarioMs({ ms: 29_999 })
      const beforeFirstRetry = service.readPollCount()

      await advanceScenarioMs({ ms: 1 })
      const afterFirstRetry = service.readPollCount()

      return [afterStart, beforeFirstRetry, afterFirstRetry]
    } finally {
      service.disposeSubscriptions()
      service.stop()
      fetchSpy.mockRestore()
      vi.useRealTimers()
    }
  },

  async refreshIntervalByWorkHoursCheckpoints(params: {
    offHoursIntervalMs: number
    workHoursIntervalMs: number
  }): Promise<{ pollCount: number; refreshIntervalMs: number | undefined }[]> {
    const { offHoursIntervalMs, workHoursIntervalMs } = params
    const settings = resolveWorkHoursScenarioSettings({ offHoursIntervalMs, workHoursIntervalMs })
    const fetchSpy = vi.spyOn(settingsRepoSingleton(), 'fetch').mockReturnValue(settings)
    vi.useFakeTimers()
    vi.setSystemTime(resolveLocalTimeAtMs({ hour: 12 }))
    const service = new SeededSnapshotUsagePollService()

    try {
      settings.isMobileServerEnabled = true
      emitConnectedDevices({ count: 1 })
      await service.start()
      const checkpoints = [resolvePollCheckpoint({ service })]

      await advanceScenarioMs({ ms: workHoursIntervalMs * 2 })
      checkpoints.push(resolvePollCheckpoint({ service }))

      vi.setSystemTime(resolveLocalTimeAtMs({ hour: 20 }))
      await service.refreshTracker({ trackerId: 'scenario-tracker' })
      checkpoints.push(resolvePollCheckpoint({ service }))

      await advanceScenarioMs({ ms: offHoursIntervalMs / 2 })
      checkpoints.push(resolvePollCheckpoint({ service }))

      await advanceScenarioMs({ ms: offHoursIntervalMs / 2 })
      checkpoints.push(resolvePollCheckpoint({ service }))

      return checkpoints
    } finally {
      service.disposeSubscriptions()
      service.stop()
      fetchSpy.mockRestore()
      vi.useRealTimers()
    }
  },

  async refreshTrackerEmittedNextRefreshDeltas(params: {
    advanceBeforeManualRefreshMs: number
    intervalMs: number
  }): Promise<{ isRefreshing: boolean; nextRefreshDeltaMs?: number }[]> {
    const { advanceBeforeManualRefreshMs, intervalMs } = params
    const settings = resolveScenarioSettings({ intervalMs })
    const fetchSpy = vi.spyOn(settingsRepoSingleton(), 'fetch').mockReturnValue(settings)
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)
    const service = new ProbeUsagePollService()
    const emitted: { isRefreshing: boolean; nextRefreshDeltaMs?: number }[] = []
    const subscription = appEventBusSingleton().subscribe({
      listener: (snapshot) => {
        const provider = snapshot.providers[0]

        if (provider === undefined) {
          return
        }

        const resolveNextRefreshDeltaMs = (): number | undefined => {
          if (provider.nextRefreshAt === undefined) {
            return undefined
          }

          return provider.nextRefreshAt - Date.now()
        }

        emitted.push({
          isRefreshing: provider.isRefreshing ?? false,
          nextRefreshDeltaMs: resolveNextRefreshDeltaMs(),
        })
      },
      type: AppEventType.USAGE_SNAPSHOT,
    })

    try {
      await service.start()
      service.setWindowVisibility({ isVisible: true })
      await flushAsyncWork()
      await advanceScenarioMs({ ms: advanceBeforeManualRefreshMs })
      await service.refreshTracker({ trackerId: 'scenario-tracker' })

      return emitted
    } finally {
      subscription.unsubscribe()
      service.disposeSubscriptions()
      service.stop()
      fetchSpy.mockRestore()
      vi.useRealTimers()
    }
  },

  async removedTrackerRetryCountResetPollCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params
    const settings = resolveScenarioSettings({ intervalMs })
    const fetchSpy = vi.spyOn(settingsRepoSingleton(), 'fetch').mockReturnValue(settings)
    vi.useFakeTimers()
    const service = new StagedPollErrorProbeUsagePollService()

    try {
      service.stageNetworkError()
      emitConnectedDevices({ count: 1 })
      await service.start()
      const afterStart = service.readPollCount()

      emitSettingsSaved({
        settings: resolveNextSettings({
          settings,
          update: {
            trackers: settings.trackers.filter((tracker) => {
              return tracker.id !== 'scenario-tracker'
            }),
          },
        }),
      })
      await flushAsyncWork()
      const afterRemovedSave = service.readPollCount()

      await advanceScenarioMs({ ms: 30_000 })
      const afterRetryWindow = service.readPollCount()

      emitSettingsSaved({ settings: resolveNextSettings({ settings, update: {} }) })
      await flushAsyncWork()
      const afterReAddedSave = service.readPollCount()

      await advanceScenarioMs({ ms: 29_999 })
      const beforeRetry = service.readPollCount()

      await advanceScenarioMs({ ms: 1 })
      const afterRetry = service.readPollCount()

      return [afterStart, afterRemovedSave, afterRetryWindow, afterReAddedSave, beforeRetry, afterRetry]
    } finally {
      service.disposeSubscriptions()
      service.stop()
      fetchSpy.mockRestore()
      vi.useRealTimers()
    }
  },

  async removedWhileInFlightTrackerRetryCountResetPollCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params
    const settings = resolveScenarioSettings({ intervalMs })
    const fetchSpy = vi.spyOn(settingsRepoSingleton(), 'fetch').mockReturnValue(settings)
    vi.useFakeTimers()
    const service = new StagedPollErrorProbeUsagePollService()

    try {
      // The connect-triggered poll is still in flight when a save removes
      // the tracker: the completed poll must not create a failure count for
      // a tracker that no longer exists, so re-adding it starts the retries
      // from the first delay (30 s, not 60 s).
      await service.start()
      service.stageNetworkError()
      emitConnectedDevices({ count: 1 })
      const afterConnectWhileInFlight = service.readPollCount()

      emitSettingsSaved({
        settings: resolveNextSettings({
          settings,
          update: {
            trackers: settings.trackers.filter((tracker) => {
              return tracker.id !== 'scenario-tracker'
            }),
          },
        }),
      })
      await flushAsyncWork()
      const afterRemovedSave = service.readPollCount()

      await advanceScenarioMs({ ms: 30_000 })
      const afterRetryWindow = service.readPollCount()

      emitSettingsSaved({ settings: resolveNextSettings({ settings, update: {} }) })
      await flushAsyncWork()
      const afterReAddedSave = service.readPollCount()

      await advanceScenarioMs({ ms: 29_999 })
      const beforeRetry = service.readPollCount()

      await advanceScenarioMs({ ms: 1 })
      const afterRetry = service.readPollCount()

      return [afterConnectWhileInFlight, afterRemovedSave, afterRetryWindow, afterReAddedSave, beforeRetry, afterRetry]
    } finally {
      service.disposeSubscriptions()
      service.stop()
      fetchSpy.mockRestore()
      vi.useRealTimers()
    }
  },

  async resumeDelayByWorkHoursPollCounts(params: {
    offHoursIntervalMs: number
    workHoursIntervalMs: number
  }): Promise<number[]> {
    const { offHoursIntervalMs, workHoursIntervalMs } = params
    const settings = resolveWorkHoursScenarioSettings({ offHoursIntervalMs, workHoursIntervalMs })
    const fetchSpy = vi.spyOn(settingsRepoSingleton(), 'fetch').mockReturnValue(settings)
    const cycleStartedAt = resolveLocalTimeAtMs({ hour: 17, minute: 45 })
    vi.useFakeTimers()
    vi.setSystemTime(cycleStartedAt + workHoursIntervalMs / 2)
    const service = new SeededSnapshotUsagePollService()
    service.seedSnapshot({ fetchedAt: cycleStartedAt })

    try {
      settings.isMobileServerEnabled = true
      emitConnectedDevices({ count: 1 })
      await service.start()
      const pollCounts = [service.readPollCount()]

      await advanceScenarioMs({ ms: workHoursIntervalMs / 2 - 60_000 })
      pollCounts.push(service.readPollCount())

      await advanceScenarioMs({ ms: 60_000 })
      pollCounts.push(service.readPollCount())

      await advanceScenarioMs({ ms: workHoursIntervalMs })
      pollCounts.push(service.readPollCount())

      await advanceScenarioMs({ ms: workHoursIntervalMs })
      pollCounts.push(service.readPollCount())

      await advanceScenarioMs({ ms: workHoursIntervalMs })
      pollCounts.push(service.readPollCount())

      return pollCounts
    } finally {
      service.disposeSubscriptions()
      service.stop()
      fetchSpy.mockRestore()
      vi.useRealTimers()
    }
  },

  async screenLockUnlockFreshResumePollCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params

    return await runPollScenario({
      intervalMs,
      run: async ({ service }) => {
        await service.start()
        service.setWindowVisibility({ isVisible: true })
        await flushAsyncWork()
        const afterShow = service.readPollCount()

        service.setScreenIsLocked({ isLocked: true })
        await advanceScenarioMs({ ms: 400 })
        const afterLockedAdvance = service.readPollCount()

        service.setScreenIsLocked({ isLocked: false })
        await flushAsyncWork()
        const afterUnlock = service.readPollCount()

        await advanceScenarioMs({ ms: intervalMs - 400 })
        const afterRemainderAdvance = service.readPollCount()

        return [afterShow, afterLockedAdvance, afterUnlock, afterRemainderAdvance]
      },
    })
  },

  async screenLockVisibleStopsPollCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params

    return await runPollScenario({
      intervalMs,
      run: async ({ service }) => {
        await service.start()
        service.setWindowVisibility({ isVisible: true })
        await flushAsyncWork()
        const afterShow = service.readPollCount()

        service.setScreenIsLocked({ isLocked: true })
        await advanceScenarioMs({ ms: intervalMs * 2 })
        const afterLockedAdvance = service.readPollCount()

        service.setScreenIsLocked({ isLocked: false })
        await flushAsyncWork()
        const afterUnlock = service.readPollCount()

        await advanceScenarioMs({ ms: intervalMs })
        const afterUnlockAdvance = service.readPollCount()

        return [afterShow, afterLockedAdvance, afterUnlock, afterUnlockAdvance]
      },
    })
  },

  async screenLockWithDeviceConnectedPollCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params

    return await runPollScenario({
      intervalMs,
      run: async ({ service }) => {
        emitConnectedDevices({ count: 1 })
        await service.start()
        const afterConnectedStart = service.readPollCount()

        service.setScreenIsLocked({ isLocked: true })
        await flushAsyncWork()
        const afterLock = service.readPollCount()

        await advanceScenarioMs({ ms: intervalMs })
        const afterFirstInterval = service.readPollCount()

        service.setScreenIsLocked({ isLocked: false })
        await flushAsyncWork()
        const afterUnlock = service.readPollCount()

        await advanceScenarioMs({ ms: intervalMs })
        const afterSecondInterval = service.readPollCount()

        return [afterConnectedStart, afterLock, afterFirstInterval, afterUnlock, afterSecondInterval]
      },
    })
  },

  async secondDeviceConnectHiddenPollCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params

    return await runPollScenario({
      intervalMs,
      run: async ({ service }) => {
        emitConnectedDevices({ count: 1 })
        await service.start()
        const afterConnectedStart = service.readPollCount()

        emitConnectedDevices({ count: 2 })
        await flushAsyncWork()
        const afterSecondDevice = service.readPollCount()

        await advanceScenarioMs({ ms: intervalMs })
        const afterFirstInterval = service.readPollCount()

        return [afterConnectedStart, afterSecondDevice, afterFirstInterval]
      },
    })
  },

  async serverEnabledHiddenMatrixPollCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params

    return await runPollScenario({
      intervalMs,
      run: async ({ service, settings }) => {
        settings.isMobileServerEnabled = true
        emitConnectedDevices({ count: 1 })
        await service.start()
        const afterHiddenStart = service.readPollCount()

        await advanceScenarioMs({ ms: intervalMs * 2 })
        const afterHiddenAdvance = service.readPollCount()

        service.setWindowVisibility({ isVisible: false })
        await advanceScenarioMs({ ms: intervalMs * 2 })
        const afterStillHiddenAdvance = service.readPollCount()

        return [afterHiddenStart, afterHiddenAdvance, afterStillHiddenAdvance]
      },
    })
  },

  async serverEnabledZeroDevicesStartPollCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params

    return await runPollScenario({
      intervalMs,
      run: async ({ service, settings }) => {
        settings.isMobileServerEnabled = true
        await service.start()
        const afterHiddenStart = service.readPollCount()

        await advanceScenarioMs({ ms: intervalMs * 2 })
        const afterHiddenAdvance = service.readPollCount()

        return [afterHiddenStart, afterHiddenAdvance]
      },
    })
  },

  async serverToggleMatrixPollCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params

    return await runPollScenario({
      intervalMs,
      run: async ({ service, settings }) => {
        await service.start()
        const afterDisabledStart = service.readPollCount()

        settings.isMobileServerEnabled = true
        emitSettingsSaved({ settings })
        await flushAsyncWork()
        emitConnectedDevices({ count: 1 })
        const afterEnabledSave = service.readPollCount()

        await advanceScenarioMs({ ms: intervalMs * 2 })
        const afterEnabledAdvance = service.readPollCount()

        settings.isMobileServerEnabled = false
        emitConnectedDevices({ count: 0 })
        emitSettingsSaved({ settings })
        await flushAsyncWork()
        const afterDisabledSave = service.readPollCount()

        await advanceScenarioMs({ ms: intervalMs * 2 })
        const afterDisabledAdvance = service.readPollCount()

        return [afterDisabledStart, afterEnabledSave, afterEnabledAdvance, afterDisabledSave, afterDisabledAdvance]
      },
    })
  },

  async settingsSavedRemovedTrackerDuringInFlightPollCounts(params: { intervalMs: number }): Promise<number[][]> {
    const { intervalMs } = params
    const settings = resolveTrackerMutationScenarioSettings({ intervalMs })
    const nextSettings = resolveNextSettings({
      settings,
      update: {
        trackers: settings.trackers.filter((tracker) => {
          return tracker.id !== 'scenario-tracker-a'
        }),
      },
    })
    const fetchSpy = vi.spyOn(settingsRepoSingleton(), 'fetch').mockReturnValue(settings)
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)
    const service = new ProbeUsagePollService()

    const readPollCounts = (): number[] => {
      return ['scenario-tracker-a', 'scenario-tracker-b'].map((trackerId) => {
        return service.readPollCountByTrackerId({ trackerId })
      })
    }

    try {
      await service.start()
      emitConnectedDevices({ count: 1 })
      const afterConnectWhileInFlight = readPollCounts()

      emitSettingsSaved({ settings: nextSettings })
      await flushAsyncWork()
      const afterRemovedSave = readPollCounts()

      await advanceScenarioMs({ ms: intervalMs })
      const afterFirstInterval = readPollCounts()

      await advanceScenarioMs({ ms: intervalMs })
      const afterSecondInterval = readPollCounts()

      return [afterConnectWhileInFlight, afterRemovedSave, afterFirstInterval, afterSecondInterval]
    } finally {
      service.disposeSubscriptions()
      service.stop()
      fetchSpy.mockRestore()
      vi.useRealTimers()
    }
  },

  async settingsSavedTrackerMutationPollCounts(params: {
    intervalMs: number
    isGateDisabledAfterStart?: boolean
    mutation: { kind: string; newIntervalMs?: number }
  }): Promise<number[][]> {
    const { intervalMs, isGateDisabledAfterStart = false, mutation } = params
    const settings = resolveTrackerMutationScenarioSettings({ intervalMs })
    const fetchSpy = vi.spyOn(settingsRepoSingleton(), 'fetch').mockReturnValue(settings)
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)
    const service = new ProbeUsagePollService()
    const trackedTrackerIds = ['scenario-tracker-a', 'scenario-tracker-b']

    if (mutation.kind === 'add') {
      trackedTrackerIds.push('scenario-tracker-c')
    }

    const readPollCounts = (): number[] => {
      return trackedTrackerIds.map((trackerId) => {
        return service.readPollCountByTrackerId({ trackerId })
      })
    }

    try {
      emitConnectedDevices({ count: 1 })
      await service.start()
      const afterStart = readPollCounts()

      if (isGateDisabledAfterStart) {
        emitConnectedDevices({ count: 0 })
      }

      const update: Partial<SettingsData> = {
        trackers: applyTrackerMutation({ mutation, trackers: settings.trackers }),
      }

      if (mutation.kind === 'unrelated') {
        update.soundVolumePercent = 60
      }

      emitSettingsSaved({
        settings: resolveNextSettings({ settings, update }),
      })
      await flushAsyncWork()
      const afterMutationSave = readPollCounts()

      await advanceScenarioMs({ ms: intervalMs })
      const afterFirstInterval = readPollCounts()

      await advanceScenarioMs({ ms: intervalMs })
      const afterSecondInterval = readPollCounts()

      return [afterStart, afterMutationSave, afterFirstInterval, afterSecondInterval]
    } finally {
      service.disposeSubscriptions()
      service.stop()
      fetchSpy.mockRestore()
      vi.useRealTimers()
    }
  },

  async suspendDuringInFlightPollCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params
    const settings = resolveScenarioSettings({ intervalMs })
    const fetchSpy = vi.spyOn(settingsRepoSingleton(), 'fetch').mockReturnValue(settings)
    vi.useFakeTimers()
    const service = new ProbeUsagePollService()

    try {
      await service.start()
      emitConnectedDevices({ count: 1 })
      const afterConnectWhileInFlight = service.readPollCount()

      service.handleSystemSuspend()
      await flushAsyncWork()
      const afterSuspendedCompletion = service.readPollCount()

      await advanceScenarioMs({ ms: intervalMs * 2 })
      const afterAdvance = service.readPollCount()

      return [afterConnectWhileInFlight, afterSuspendedCompletion, afterAdvance]
    } finally {
      service.disposeSubscriptions()
      service.stop()
      fetchSpy.mockRestore()
      vi.useRealTimers()
    }
  },

  async systemResumeTrackerResumePollCounts(params: {
    freshTrackerAgeMs: number
    intervalMs: number
    staleTrackerAgeMs: number
  }): Promise<{ freshPollCount: number; pausedPollCount: number; stalePollCount: number }[]> {
    const { freshTrackerAgeMs, intervalMs, staleTrackerAgeMs } = params
    const settings = resolveSystemResumeScenarioSettings({ intervalMs })
    const fetchSpy = vi.spyOn(settingsRepoSingleton(), 'fetch').mockReturnValue(settings)
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)
    const service = new SeededSnapshotUsagePollService()
    service.seedSnapshot({ fetchedAt: 1_000_000 - freshTrackerAgeMs, trackerId: 'scenario-fresh-tracker' })
    service.seedSnapshot({ fetchedAt: 1_000_000 - staleTrackerAgeMs, trackerId: 'scenario-paused-tracker' })
    service.seedSnapshot({ fetchedAt: 1_000_000 - staleTrackerAgeMs, trackerId: 'scenario-stale-tracker' })

    const readCheckpoint = (): { freshPollCount: number; pausedPollCount: number; stalePollCount: number } => {
      return {
        freshPollCount: service.readPollCountByTrackerId({ trackerId: 'scenario-fresh-tracker' }),
        pausedPollCount: service.readPollCountByTrackerId({ trackerId: 'scenario-paused-tracker' }),
        stalePollCount: service.readPollCountByTrackerId({ trackerId: 'scenario-stale-tracker' }),
      }
    }

    try {
      // The device connects before the settings are loaded so nothing resumes
      // yet, and suspending before start() keeps start() from resuming the
      // trackers, so the seeded cycles survive into the resume.
      emitConnectedDevices({ count: 1 })
      service.handleSystemSuspend()
      await service.start()
      const afterSuspendedStart = readCheckpoint()

      service.handleSystemResume()
      await flushAsyncWork()
      const afterResume = readCheckpoint()

      await advanceScenarioMs({ ms: intervalMs - freshTrackerAgeMs })
      const afterFreshRemainder = readCheckpoint()

      await advanceScenarioMs({ ms: freshTrackerAgeMs })
      const afterFullInterval = readCheckpoint()

      return [afterSuspendedStart, afterResume, afterFreshRemainder, afterFullInterval]
    } finally {
      service.disposeSubscriptions()
      service.stop()
      fetchSpy.mockRestore()
      vi.useRealTimers()
    }
  },

  async systemResumeWhileLockedPollCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params

    return await runPollScenario({
      intervalMs,
      run: async ({ service }) => {
        await service.start()
        service.setWindowVisibility({ isVisible: true })
        await flushAsyncWork()
        const afterShow = service.readPollCount()

        service.setScreenIsLocked({ isLocked: true })
        service.handleSystemSuspend()
        service.handleSystemResume()
        await advanceScenarioMs({ ms: intervalMs })
        const afterResumeWhileLocked = service.readPollCount()

        service.setScreenIsLocked({ isLocked: false })
        await flushAsyncWork()
        const afterUnlock = service.readPollCount()

        await advanceScenarioMs({ ms: intervalMs })
        const afterUnlockAdvance = service.readPollCount()

        return [afterShow, afterResumeWhileLocked, afterUnlock, afterUnlockAdvance]
      },
    })
  },

  async systemSuspendHiddenPollCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params

    return await runPollScenario({
      intervalMs,
      run: async ({ service }) => {
        emitConnectedDevices({ count: 1 })
        await service.start()
        const afterConnectedStart = service.readPollCount()

        await advanceScenarioMs({ ms: intervalMs })
        const afterFirstInterval = service.readPollCount()

        service.handleSystemSuspend()
        await advanceScenarioMs({ ms: intervalMs * 2 })
        const afterSuspendAdvance = service.readPollCount()

        return [afterConnectedStart, afterFirstInterval, afterSuspendAdvance]
      },
    })
  },

  async tokenRefreshErrorPollCounts(params: { intervalMs: number }): Promise<{
    errorMessage: string
    pollCounts: number[]
  }> {
    const { intervalMs } = params
    const settings = resolveClaudeScenarioSettings({ intervalMs })
    const fetchSpy = vi.spyOn(settingsRepoSingleton(), 'fetch').mockReturnValue(settings)
    vi.useFakeTimers()
    const service = new TokenAndProviderErrorProbeUsagePollService()

    try {
      service.useProvider({
        provider: new StubClaudeUsageProvider({ firstCallErrorStatus: 401 }),
        providerId: ProviderIdMapper.CLAUDE,
      })
      service.stageAccessTokenResolved({ accessToken: 'stale-access-token' })
      service.stageTokenRefreshError({ errorMessage: 'scenario refresh command failed' })
      emitConnectedDevices({ count: 1 })
      await service.start()
      const afterStart = service.readPollCount()
      const errorMessage = service.getSnapshot().providers[0]?.errorMessage ?? ''

      await advanceScenarioMs({ ms: intervalMs - 1 })
      const beforeInterval = service.readPollCount()

      await advanceScenarioMs({ ms: 1 })
      const afterInterval = service.readPollCount()

      return { errorMessage, pollCounts: [afterStart, beforeInterval, afterInterval] }
    } finally {
      service.disposeSubscriptions()
      service.stop()
      fetchSpy.mockRestore()
      vi.useRealTimers()
    }
  },

  async transientRetryRecoveryPollCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params
    const settings = resolveScenarioSettings({ intervalMs })
    const fetchSpy = vi.spyOn(settingsRepoSingleton(), 'fetch').mockReturnValue(settings)
    vi.useFakeTimers()
    const service = new StagedPollErrorProbeUsagePollService()

    try {
      service.stageNetworkError()
      emitConnectedDevices({ count: 1 })
      await service.start()
      const afterStart = service.readPollCount()

      await advanceScenarioMs({ ms: 30_000 })
      const afterFirstRetry = service.readPollCount()

      // The second failure scheduled the 60 s retry, so the success lands at
      // the 90 s mark; after it the next poll follows the normal interval.
      service.stageSuccess()
      await advanceScenarioMs({ ms: 59_999 })
      const beforeSecondRetry = service.readPollCount()

      await advanceScenarioMs({ ms: 1 })
      const afterSecondRetry = service.readPollCount()

      await advanceScenarioMs({ ms: intervalMs })
      const afterNormalInterval = service.readPollCount()

      await advanceScenarioMs({ ms: intervalMs })
      const afterSecondNormalInterval = service.readPollCount()

      return [
        afterStart,
        afterFirstRetry,
        beforeSecondRetry,
        afterSecondRetry,
        afterNormalInterval,
        afterSecondNormalInterval,
      ]
    } finally {
      service.disposeSubscriptions()
      service.stop()
      fetchSpy.mockRestore()
      vi.useRealTimers()
    }
  },

  async transientRetryReportedIntervals(params: { intervalMs: number }): Promise<{
    recoveredInterval: { nextRefreshDeltaMs: number; refreshIntervalMs: number }
    retryInterval: { nextRefreshDeltaMs: number; refreshIntervalMs: number }
  }> {
    const { intervalMs } = params
    const settings = resolveScenarioSettings({ intervalMs })
    const fetchSpy = vi.spyOn(settingsRepoSingleton(), 'fetch').mockReturnValue(settings)
    vi.useFakeTimers()
    const service = new StagedPollErrorProbeUsagePollService()

    try {
      service.stageNetworkError()
      emitConnectedDevices({ count: 1 })
      await service.start()

      const retryProvider = service.getSnapshot().providers[0]

      service.stageSuccess()
      await advanceScenarioMs({ ms: 30_000 })

      const recoveredProvider = service.getSnapshot().providers[0]

      return {
        recoveredInterval: {
          nextRefreshDeltaMs: (recoveredProvider?.nextRefreshAt ?? -1) - Date.now(),
          refreshIntervalMs: recoveredProvider?.refreshIntervalMs ?? -1,
        },
        retryInterval: {
          nextRefreshDeltaMs: (retryProvider?.nextRefreshAt ?? -1) - Date.now(),
          refreshIntervalMs: retryProvider?.refreshIntervalMs ?? -1,
        },
      }
    } finally {
      service.disposeSubscriptions()
      service.stop()
      fetchSpy.mockRestore()
      vi.useRealTimers()
    }
  },

  async transientRetrySchedulePollCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params
    const settings = resolveScenarioSettings({ intervalMs })
    const fetchSpy = vi.spyOn(settingsRepoSingleton(), 'fetch').mockReturnValue(settings)
    vi.useFakeTimers()
    const service = new StagedPollErrorProbeUsagePollService()

    try {
      service.stageNetworkError()
      emitConnectedDevices({ count: 1 })
      await service.start()
      const afterStart = service.readPollCount()

      await advanceScenarioMs({ ms: 29_999 })
      const beforeFirstRetry = service.readPollCount()

      await advanceScenarioMs({ ms: 1 })
      const afterFirstRetry = service.readPollCount()

      await advanceScenarioMs({ ms: 59_999 })
      const beforeSecondRetry = service.readPollCount()

      await advanceScenarioMs({ ms: 1 })
      const afterSecondRetry = service.readPollCount()

      await advanceScenarioMs({ ms: 119_999 })
      const beforeThirdRetry = service.readPollCount()

      await advanceScenarioMs({ ms: 1 })
      const afterThirdRetry = service.readPollCount()

      await advanceScenarioMs({ ms: intervalMs })
      const afterNormalInterval = service.readPollCount()

      return [
        afterStart,
        beforeFirstRetry,
        afterFirstRetry,
        beforeSecondRetry,
        afterSecondRetry,
        beforeThirdRetry,
        afterThirdRetry,
        afterNormalInterval,
      ]
    } finally {
      service.disposeSubscriptions()
      service.stop()
      fetchSpy.mockRestore()
      vi.useRealTimers()
    }
  },

  async transientStatusesPollCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params
    const settings = resolveScenarioSettings({ intervalMs })
    const fetchSpy = vi.spyOn(settingsRepoSingleton(), 'fetch').mockReturnValue(settings)
    vi.useFakeTimers()
    const service = new StagedPollErrorProbeUsagePollService()

    try {
      service.stageHttpStatusError({ status: 429 })
      emitConnectedDevices({ count: 1 })
      await service.start()
      const afterStart = service.readPollCount()

      await advanceScenarioMs({ ms: 29_999 })
      const beforeFirstRetry = service.readPollCount()

      await advanceScenarioMs({ ms: 1 })
      const afterFirstRetry = service.readPollCount()

      service.stageHttpStatusError({ status: 503 })
      await advanceScenarioMs({ ms: 59_999 })
      const beforeSecondRetry = service.readPollCount()

      await advanceScenarioMs({ ms: 1 })
      const afterSecondRetry = service.readPollCount()

      return [afterStart, beforeFirstRetry, afterFirstRetry, beforeSecondRetry, afterSecondRetry]
    } finally {
      service.disposeSubscriptions()
      service.stop()
      fetchSpy.mockRestore()
      vi.useRealTimers()
    }
  },

  async triggerTrackerOutcome(params: {
    exitCode: number
    isTimedOut: boolean
    output: string
    trackerId: string
  }): Promise<{
    emittedIsTriggering: boolean[]
    emittedTriggerErrorMessages: (string | undefined)[]
    isFirstResultReturned: boolean
    isSecondResultReturned: boolean
    pollCount: number
    triggeredTrackerIds: string[]
  }> {
    const { exitCode, isTimedOut, output, trackerId } = params

    return await runTriggerScenario({
      run: async ({ service }) => {
        service.triggerExitCode = exitCode
        service.triggerIsTimedOut = isTimedOut
        service.triggerOutput = output
        const [firstTriggerResult, secondTriggerResult] = await Promise.all([
          service.triggerTracker({ trackerId }),
          service.triggerTracker({ trackerId }),
        ])

        return {
          emittedIsTriggering: service.emittedIsTriggering,
          emittedTriggerErrorMessages: service.emittedTriggerErrorMessages,
          isFirstResultReturned: firstTriggerResult !== undefined,
          isSecondResultReturned: secondTriggerResult !== undefined,
          pollCount: service.readPollCount(),
          triggeredTrackerIds: service.triggeredTrackerIds,
        }
      },
    })
  },

  async triggerTrackerOutcomeAfterRetry(params: { trackerId: string }): Promise<{
    emittedTriggerErrorMessages: (string | undefined)[]
    finalTriggerErrorMessage: string | undefined
  }> {
    const { trackerId } = params

    return await runTriggerScenario({
      run: async ({ service }) => {
        service.triggerExitCode = 127
        service.triggerOutput = 'boom'
        await service.triggerTracker({ trackerId })
        service.triggerExitCode = 0
        service.triggerOutput = ''
        await service.triggerTracker({ trackerId })

        return {
          emittedTriggerErrorMessages: service.emittedTriggerErrorMessages,
          finalTriggerErrorMessage: service.getSnapshot().providers[0]?.triggerErrorMessage,
        }
      },
    })
  },

  async windowVisibilityMatrixPollCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params

    return await runPollScenario({
      intervalMs,
      run: async ({ service }) => {
        await service.start()
        const afterHiddenStart = service.readPollCount()

        service.setWindowVisibility({ isVisible: true })
        await flushAsyncWork()
        const afterVisible = service.readPollCount()

        await advanceScenarioMs({ ms: intervalMs * 2 })
        const afterVisibleAdvance = service.readPollCount()

        service.setWindowVisibility({ isVisible: false })
        await advanceScenarioMs({ ms: intervalMs * 2 })
        const afterHiddenAdvance = service.readPollCount()

        return [afterHiddenStart, afterVisible, afterVisibleAdvance, afterHiddenAdvance]
      },
    })
  },
}
