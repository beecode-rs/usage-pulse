import { vi } from 'vitest'

vi.mock('electron', () => ({ app: { getPath: (): string => '/tmp' } }))

import { AppEventType } from '#src/main/business/enum/app-event-type-enum'
import { settingsRepoSingleton } from '#src/main/business/repo/settings-repo-singleton'
import { appEventBusSingleton } from '#src/main/business/service/app-event-bus-singleton'
import { _UsagePollService } from '#src/main/business/service/usage-poll-service-singleton'
import { type UsageProvider } from '#src/main/business/service/usage-provider/index'
import { type ClaudeAccessTokenSource } from '#src/shared/business/enum/claude-access-token-source-enum'
import { ProviderIdMapper } from '#src/shared/business/enum/provider-id-mapper-enum'
import { UsageActivityStatus } from '#src/shared/business/enum/usage-activity-status-enum'
import { SettingsModel, type TrackerConfig } from '#src/shared/business/model/settings-model'
import { type TrackerTriggerResult } from '#src/shared/business/model/tracker-trigger-model'
import { type ProviderSnapshot, type UsageWindow } from '#src/shared/business/model/usage-model'
import { constant } from '#src/shared/util/constant'
import { errorUtil } from '#src/shared/util/error-util'

class ProbeUsagePollService extends _UsagePollService {
  protected _pollCount = 0

  readPollCount(): number {
    return this._pollCount
  }

  protected override _hydratePersistedSnapshots(): Promise<void> {
    return Promise.resolve(undefined)
  }

  protected override _persistSnapshots(): void {
    return undefined
  }

  protected override _pollTracker(params: { tracker: TrackerConfig }): Promise<ProviderSnapshot> {
    const { tracker } = params
    this._pollCount += 1

    return Promise.resolve({
      fetchedAt: Date.now(),
      providerId: tracker.providerId,
      status: UsageActivityStatus.OK,
      trackerId: tracker.id,
      trackerName: tracker.name,
      usage: [],
    })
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
    service.stop()
    fetchSpy.mockRestore()
    vi.useRealTimers()
  }
}

const flushAsyncWork = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(0)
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
  seedSnapshot(params: { fetchedAt: number }): void {
    const { fetchedAt } = params
    this._snapshotByTrackerId.set('scenario-tracker', {
      fetchedAt,
      providerId: ProviderIdMapper.ZAI,
      status: UsageActivityStatus.OK,
      trackerId: 'scenario-tracker',
      trackerName: 'Scenario Tracker',
      usage: [],
    })
  }
}

export const usagePollServiceContractHarness = {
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
      service.stop()
      fetchSpy.mockRestore()
      vi.useRealTimers()
    }
  },

  async serverEnabledHiddenMatrixPollCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params

    return await runPollScenario({
      intervalMs,
      run: async ({ service, settings }) => {
        settings.isMobileServerEnabled = true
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

  async serverToggleMatrixPollCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params

    return await runPollScenario({
      intervalMs,
      run: async ({ service, settings }) => {
        await service.start()
        const afterDisabledStart = service.readPollCount()

        settings.isMobileServerEnabled = true
        await service.restart()
        const afterEnabledRestart = service.readPollCount()

        await advanceScenarioMs({ ms: intervalMs * 2 })
        const afterEnabledAdvance = service.readPollCount()

        settings.isMobileServerEnabled = false
        await service.restart()
        const afterDisabledRestart = service.readPollCount()

        await advanceScenarioMs({ ms: intervalMs * 2 })
        const afterDisabledAdvance = service.readPollCount()

        return [
          afterDisabledStart,
          afterEnabledRestart,
          afterEnabledAdvance,
          afterDisabledRestart,
          afterDisabledAdvance,
        ]
      },
    })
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
