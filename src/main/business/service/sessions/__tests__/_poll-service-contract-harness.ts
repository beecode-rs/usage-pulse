import { vi } from 'vitest'

import { AppEventType } from '#src/main/business/enum/app-event-type-enum'
import { settingsRepoSingleton } from '#src/main/business/repo/settings-repo-singleton'
import { appEventBusSingleton } from '#src/main/business/service/app-event-bus-singleton'
import { _SessionsPollService } from '#src/main/business/service/sessions/poll-service-singleton'
import { SessionProviderMapper } from '#src/shared/business/enum/session-provider-mapper-enum'
import { SessionStatusMapper } from '#src/shared/business/enum/session-status-mapper-enum'
import { type MobileConnectedDevice } from '#src/shared/business/model/mobile-api-model'
import { type SessionInfo, type SessionSnapshot } from '#src/shared/business/model/session-model'
import { type SettingsData, SettingsModel } from '#src/shared/business/model/settings-model'

// Stages the fetch (fetchedAt and sessions) so the production
// _refreshSnapshot runs for every scenario: the idle count update, the
// snapshot store and the event emission are all the real code, only the
// fetch is stubbed.
class ProbeSessionsPollService extends _SessionsPollService {
  protected _refreshCount = 0

  readRefreshCount(): number {
    return this._refreshCount
  }

  // Every scenario shares the real singleton event bus, so the instance must
  // stop listening before a later scenario emits its own device-count events.
  disposeSubscriptions(): void {
    this._mobileDevicesChangedSubscription.unsubscribe()
    this._settingsSavedSubscription.unsubscribe()
  }

  protected override _fetchSnapshot(): Promise<SessionSnapshot> {
    this._refreshCount += 1

    return Promise.resolve({ fetchedAt: 0, sessions: [], unreachableHosts: [] })
  }
}

// The stored snapshot is fresh at every refresh (fetchedAt is the faked now),
// so showing the window reschedules the next poll instead of refreshing
// immediately like the stale-snapshot probe does.
class FreshSnapshotProbeSessionsPollService extends ProbeSessionsPollService {
  protected override _fetchSnapshot(): Promise<SessionSnapshot> {
    this._refreshCount += 1

    return Promise.resolve({ fetchedAt: Date.now(), sessions: [], unreachableHosts: [] })
  }
}

// Stages the fetch outcome so the idle backoff terms can drive a BUSY or
// WAITING session (which resets the idle count through the production
// success path) and an error poll (which must leave the count untouched
// because the production catch path never updates it).
class StagedFetchProbeSessionsPollService extends _SessionsPollService {
  protected _fetchCount = 0
  protected _stagedErrorMessage: string | undefined
  protected _stagedSessionStatus: SessionStatusMapper | undefined

  readFetchCount(): number {
    return this._fetchCount
  }

  disposeSubscriptions(): void {
    this._mobileDevicesChangedSubscription.unsubscribe()
    this._settingsSavedSubscription.unsubscribe()
  }

  stageError(params: { errorMessage: string }): void {
    this._stagedErrorMessage = params.errorMessage
  }

  stageSessionStatus(params: { status: SessionStatusMapper }): void {
    this._stagedSessionStatus = params.status
  }

  stageSessionStatusCleared(): void {
    this._stagedSessionStatus = undefined
  }

  protected override _fetchSnapshot(): Promise<SessionSnapshot> {
    this._fetchCount += 1

    if (this._stagedErrorMessage !== undefined) {
      return Promise.reject(new Error(this._stagedErrorMessage))
    }

    const sessions: SessionInfo[] = []

    if (this._stagedSessionStatus !== undefined) {
      sessions.push(resolveScenarioSession({ status: this._stagedSessionStatus }))
    }

    return Promise.resolve({ fetchedAt: Date.now(), sessions, unreachableHosts: [] })
  }
}

// Resolves the effective interval for an explicit (base interval, idle
// count) pair, pinning the backoff cap arithmetic without driving the timer
// machinery.
class BackoffResolverProbeSessionsPollService extends _SessionsPollService {
  readResolvedIntervalMs(params: { baseIntervalMs: number; idlePollCount: number }): number {
    this._settings = new SettingsModel({
      settings: { ...new SettingsModel(), sessionsRefreshIntervalMs: params.baseIntervalMs },
    })
    this._idlePollCount = params.idlePollCount

    return this._resolveRefreshIntervalMs()
  }

  disposeSubscriptions(): void {
    this._mobileDevicesChangedSubscription.unsubscribe()
    this._settingsSavedSubscription.unsubscribe()
  }
}

// Holds the fetch open so a manual refreshNow can join a timer refresh that
// is still in flight, pinning that the owner reschedules with the count the
// manual reset left behind.
class DeferredFetchProbeSessionsPollService extends _SessionsPollService {
  protected _fetchCount = 0
  protected _resolveFetch: (() => void) | undefined

  readFetchCount(): number {
    return this._fetchCount
  }

  disposeSubscriptions(): void {
    this._mobileDevicesChangedSubscription.unsubscribe()
    this._settingsSavedSubscription.unsubscribe()
  }

  releaseFetch(): void {
    this._resolveFetch?.()
    this._resolveFetch = undefined
  }

  triggerTimerRefresh(): void {
    void this._onRefreshTimer()
  }

  protected override _fetchSnapshot(): Promise<SessionSnapshot> {
    this._fetchCount += 1

    return new Promise<SessionSnapshot>((resolve) => {
      this._resolveFetch = () => {
        resolve({ fetchedAt: Date.now(), sessions: [], unreachableHosts: [] })
      }
    })
  }
}

// Runs the production refresh pipeline (fetch, store and emit) with a staged
// snapshot or error, so the emission scenarios observe the real events.
class EmissionProbeSessionsPollService extends _SessionsPollService {
  readonly emittedFetchedAts: number[] = []
  readonly emittedFetchedIntervalMs: number[] = []
  readonly emittedSnapshotFetchedAts: number[] = []
  readonly emittedSnapshotHasError: boolean[] = []
  protected _stagedErrorMessage: string | undefined
  protected _stagedSnapshot: SessionSnapshot | undefined
  protected _fetchedSubscription: { unsubscribe: () => void } | undefined
  protected _snapshotSubscription: { unsubscribe: () => void } | undefined

  startObserving(): void {
    this._snapshotSubscription = appEventBusSingleton().subscribe({
      listener: (snapshot) => {
        this.emittedSnapshotFetchedAts.push(snapshot.fetchedAt)
        this.emittedSnapshotHasError.push(snapshot.errorMessage !== undefined)
      },
      type: AppEventType.SESSIONS_SNAPSHOT,
    })
    this._fetchedSubscription = appEventBusSingleton().subscribe({
      listener: (update) => {
        this.emittedFetchedAts.push(update.fetchedAt)
        this.emittedFetchedIntervalMs.push(update.refreshIntervalMs)
      },
      type: AppEventType.SESSIONS_FETCHED,
    })
  }

  stopObserving(): void {
    this._snapshotSubscription?.unsubscribe()
    this._fetchedSubscription?.unsubscribe()
  }

  disposeSubscriptions(): void {
    this._mobileDevicesChangedSubscription.unsubscribe()
    this._settingsSavedSubscription.unsubscribe()
  }

  stageError(params: { errorMessage: string }): void {
    const { errorMessage } = params
    this._stagedSnapshot = undefined
    this._stagedErrorMessage = errorMessage
  }

  stageSnapshot(params: { snapshot: SessionSnapshot }): void {
    const { snapshot } = params
    this._stagedErrorMessage = undefined
    this._stagedSnapshot = snapshot
  }

  protected override _fetchSnapshot(): Promise<SessionSnapshot> {
    const stagedErrorMessage = this._stagedErrorMessage
    const stagedSnapshot = this._stagedSnapshot

    if (stagedErrorMessage !== undefined) {
      return Promise.reject(new Error(stagedErrorMessage))
    }

    if (stagedSnapshot === undefined) {
      return Promise.reject(new Error('no snapshot or error staged for this refresh'))
    }

    return Promise.resolve(stagedSnapshot)
  }
}

const resolveScenarioSession = (params: { status: SessionStatusMapper }): SessionInfo => {
  const { status } = params

  return {
    cwd: '/scenario/repo',
    kind: 'interactive',
    name: 'scenario-session',
    provider: SessionProviderMapper.OPENCODE,
    sessionId: 'scenario-session-id',
    startedAt: 1,
    status,
  }
}

// Same session content as resolveScenarioSession with the object keys inserted
// in a different order: the snapshot compare must not depend on key order.
const resolveScenarioSessionScrambledKeys = (params: { status: SessionStatusMapper }): SessionInfo => {
  const { status } = params

  return {
    ...{ provider: SessionProviderMapper.OPENCODE, sessionId: 'scenario-session-id', startedAt: 1, status },
    ...{ cwd: '/scenario/repo', kind: 'interactive', name: 'scenario-session' },
  }
}

const resolveScenarioSettings = (params: { intervalMs: number }): SettingsModel => {
  const { intervalMs } = params

  return new SettingsModel({
    settings: {
      ...new SettingsModel(),
      isMobileServerEnabled: false,
      sessionsRefreshIntervalMs: intervalMs,
    },
  })
}

const runPollScenario = async (params: {
  intervalMs: number
  run: (params: { service: ProbeSessionsPollService; settings: SettingsModel }) => Promise<number[]>
}): Promise<number[]> => {
  const { intervalMs, run } = params
  const settings = resolveScenarioSettings({ intervalMs })
  const fetchSpy = vi.spyOn(settingsRepoSingleton(), 'fetch').mockReturnValue(settings)
  vi.useFakeTimers()
  const service = new ProbeSessionsPollService()

  try {
    return await run({ service, settings })
  } finally {
    service.disposeSubscriptions()
    service.stop()
    fetchSpy.mockRestore()
    vi.useRealTimers()
  }
}

// The emission scenarios keep polling disabled (hidden window, zero devices),
// so refreshNow() runs the full store-and-emit pipeline without arming timers.
const runSnapshotEmissionScenario = async <RESULT>(params: {
  intervalMs?: number
  run: (params: { service: EmissionProbeSessionsPollService }) => Promise<RESULT>
}): Promise<RESULT> => {
  const { intervalMs = 1000, run } = params
  const settings = resolveScenarioSettings({ intervalMs })
  const fetchSpy = vi.spyOn(settingsRepoSingleton(), 'fetch').mockReturnValue(settings)
  vi.useFakeTimers()
  const service = new EmissionProbeSessionsPollService()
  service.startObserving()

  try {
    await service.start()

    return await run({ service })
  } finally {
    service.stopObserving()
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

const advanceScenarioMs = async (params: { ms: number }): Promise<void> => {
  const { ms } = params
  await vi.advanceTimersByTimeAsync(ms)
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

const resolveChangedSshHosts = (): { id: string; isEnabled: boolean; url: string }[] => {
  return [{ id: 'scenario-ssh-host', isEnabled: true, url: 'ssh://scenario-host' }]
}

const resolveStagedStatus = (params: { status: string }): SessionStatusMapper => {
  if (params.status === 'waiting') {
    return SessionStatusMapper.WAITING
  }

  return SessionStatusMapper.BUSY
}

export const sessionsPollServiceContractHarness = {
  async activeSessionBackoffResetRefreshCounts(params: { intervalMs: number; status: string }): Promise<number[]> {
    const { intervalMs, status } = params
    const settings = resolveScenarioSettings({ intervalMs })
    const fetchSpy = vi.spyOn(settingsRepoSingleton(), 'fetch').mockReturnValue(settings)
    vi.useFakeTimers()
    const service = new StagedFetchProbeSessionsPollService()

    try {
      // The first poll sees an active session, so the idle count resets and
      // the following cycles run at the base interval; three idle polls after
      // it trip the backoff again.
      service.stageSessionStatus({ status: resolveStagedStatus({ status }) })
      emitConnectedDevices({ count: 1 })
      await service.start()
      const afterActiveStart = service.readFetchCount()

      service.stageSessionStatusCleared()
      await advanceScenarioMs({ ms: intervalMs })
      const afterFirstInterval = service.readFetchCount()

      await advanceScenarioMs({ ms: intervalMs })
      const afterSecondInterval = service.readFetchCount()

      await advanceScenarioMs({ ms: intervalMs })
      const afterThirdInterval = service.readFetchCount()

      await advanceScenarioMs({ ms: intervalMs })
      const afterFourthInterval = service.readFetchCount()

      await advanceScenarioMs({ ms: intervalMs * 2 })
      const afterBackoffInterval = service.readFetchCount()

      return [
        afterActiveStart,
        afterFirstInterval,
        afterSecondInterval,
        afterThirdInterval,
        afterFourthInterval,
        afterBackoffInterval,
      ]
    } finally {
      service.disposeSubscriptions()
      service.stop()
      fetchSpy.mockRestore()
      vi.useRealTimers()
    }
  },

  backoffResolvedIntervalMs(params: { checkpoints: { baseIntervalMs: number; idlePollCount: number }[] }): number[] {
    const service = new BackoffResolverProbeSessionsPollService()

    try {
      return params.checkpoints.map((checkpoint) => {
        return service.readResolvedIntervalMs({
          baseIntervalMs: checkpoint.baseIntervalMs,
          idlePollCount: checkpoint.idlePollCount,
        })
      })
    } finally {
      service.disposeSubscriptions()
    }
  },

  async changedSnapshotEmissionCounts(params: { firstFetchedAt: number; secondFetchedAt: number }): Promise<{
    emittedFetchedAts: number[]
    emittedSnapshotCount: number
  }> {
    const { firstFetchedAt, secondFetchedAt } = params

    return await runSnapshotEmissionScenario({
      run: async ({ service }) => {
        service.stageSnapshot({
          snapshot: {
            fetchedAt: firstFetchedAt,
            sessions: [resolveScenarioSession({ status: SessionStatusMapper.BUSY })],
            unreachableHosts: [],
          },
        })
        await service.refreshNow()
        service.stageSnapshot({
          snapshot: {
            fetchedAt: secondFetchedAt,
            sessions: [resolveScenarioSession({ status: SessionStatusMapper.WAITING })],
            unreachableHosts: [],
          },
        })
        await service.refreshNow()

        return {
          emittedFetchedAts: [...service.emittedFetchedAts],
          emittedSnapshotCount: service.emittedSnapshotFetchedAts.length,
        }
      },
    })
  },

  async deviceConnectDuringInFlightRefreshCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params

    return await runPollScenario({
      intervalMs,
      run: async ({ service }) => {
        await service.start()
        void service.refreshNow()
        emitConnectedDevices({ count: 1 })
        const afterConnectWhileInFlight = service.readRefreshCount()

        await flushAsyncWork()
        const afterRefreshCompleted = service.readRefreshCount()

        await advanceScenarioMs({ ms: intervalMs })
        const afterIntervalAdvance = service.readRefreshCount()

        return [afterConnectWhileInFlight, afterRefreshCompleted, afterIntervalAdvance]
      },
    })
  },

  async deviceConnectWhileVisibleRefreshCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params

    return await runPollScenario({
      intervalMs,
      run: async ({ service }) => {
        await service.start()
        service.setWindowVisibility({ isVisible: true })
        await flushAsyncWork()
        const afterShow = service.readRefreshCount()

        emitConnectedDevices({ count: 1 })
        await flushAsyncWork()
        const afterDeviceConnect = service.readRefreshCount()

        await advanceScenarioMs({ ms: intervalMs })
        const afterIntervalAdvance = service.readRefreshCount()

        return [afterShow, afterDeviceConnect, afterIntervalAdvance]
      },
    })
  },

  async deviceCountChangeWithinConnectedRangeRefreshCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params

    return await runPollScenario({
      intervalMs,
      run: async ({ service }) => {
        emitConnectedDevices({ count: 1 })
        await service.start()
        const afterConnectedStart = service.readRefreshCount()

        emitConnectedDevices({ count: 2 })
        await flushAsyncWork()
        const afterSecondDevice = service.readRefreshCount()

        await advanceScenarioMs({ ms: intervalMs })
        const afterFirstInterval = service.readRefreshCount()

        emitConnectedDevices({ count: 1 })
        await flushAsyncWork()
        const afterBackToOneDevice = service.readRefreshCount()

        await advanceScenarioMs({ ms: intervalMs })
        const afterSecondInterval = service.readRefreshCount()

        return [afterConnectedStart, afterSecondDevice, afterFirstInterval, afterBackToOneDevice, afterSecondInterval]
      },
    })
  },

  async errorPollLeavesIdleCountRefreshCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params
    const settings = resolveScenarioSettings({ intervalMs })
    const fetchSpy = vi.spyOn(settingsRepoSingleton(), 'fetch').mockReturnValue(settings)
    vi.useFakeTimers()
    const service = new StagedFetchProbeSessionsPollService()

    try {
      emitConnectedDevices({ count: 1 })
      await service.start()
      const afterStart = service.readFetchCount()

      await advanceScenarioMs({ ms: intervalMs * 2 })
      const afterTwoBaseIntervals = service.readFetchCount()

      service.stageError({ errorMessage: 'scenario fetch failure' })
      await advanceScenarioMs({ ms: intervalMs * 3 })
      const afterErrorPoll = service.readFetchCount()

      await advanceScenarioMs({ ms: intervalMs })
      const afterOneBaseInterval = service.readFetchCount()

      await advanceScenarioMs({ ms: intervalMs * 2 })
      const afterBackoffInterval = service.readFetchCount()

      return [afterStart, afterTwoBaseIntervals, afterErrorPoll, afterOneBaseInterval, afterBackoffInterval]
    } finally {
      service.disposeSubscriptions()
      service.stop()
      fetchSpy.mockRestore()
      vi.useRealTimers()
    }
  },

  async errorSnapshotEmissionCounts(params: {
    errorMessage: string
    firstFetchedAt: number
    secondFetchedAt: number
  }): Promise<{
    emittedFetchedCount: number
    emittedSnapshotCount: number
    emittedSnapshotHasError: boolean[]
  }> {
    const { errorMessage, firstFetchedAt, secondFetchedAt } = params

    return await runSnapshotEmissionScenario({
      run: async ({ service }) => {
        const session = resolveScenarioSession({ status: SessionStatusMapper.BUSY })
        service.stageSnapshot({
          snapshot: { fetchedAt: firstFetchedAt, sessions: [session], unreachableHosts: [] },
        })
        await service.refreshNow()

        service.stageError({ errorMessage })
        await service.refreshNow()

        await advanceScenarioMs({ ms: 1 })
        service.stageError({ errorMessage })
        await service.refreshNow()

        service.stageSnapshot({
          snapshot: { fetchedAt: secondFetchedAt, sessions: [session], unreachableHosts: [] },
        })
        await service.refreshNow()

        return {
          emittedFetchedCount: service.emittedFetchedAts.length,
          emittedSnapshotCount: service.emittedSnapshotFetchedAts.length,
          emittedSnapshotHasError: [...service.emittedSnapshotHasError],
        }
      },
    })
  },

  async fetchedIntervalEmissionCounts(params: { intervalMs: number }): Promise<{
    emittedFetchedIntervalMs: number[]
  }> {
    const { intervalMs } = params
    const settings = resolveScenarioSettings({ intervalMs })
    const fetchSpy = vi.spyOn(settingsRepoSingleton(), 'fetch').mockReturnValue(settings)
    vi.useFakeTimers()
    const service = new EmissionProbeSessionsPollService()
    service.startObserving()

    try {
      // The count only accumulates through the timer path (refreshNow resets
      // it), so the polls are driven by the armed timer: the connect refresh
      // reports the base interval, the second timer poll still the base, the
      // third trips the backoff, and the error poll keeps the effective
      // interval.
      service.stageSnapshot({ snapshot: { fetchedAt: 1000, sessions: [], unreachableHosts: [] } })
      emitConnectedDevices({ count: 1 })
      await service.start()
      await flushAsyncWork()

      await advanceScenarioMs({ ms: intervalMs })
      await advanceScenarioMs({ ms: intervalMs })

      service.stageError({ errorMessage: 'scenario fetch failure' })
      await advanceScenarioMs({ ms: intervalMs * 3 })

      return { emittedFetchedIntervalMs: [...service.emittedFetchedIntervalMs] }
    } finally {
      service.stopObserving()
      service.disposeSubscriptions()
      service.stop()
      fetchSpy.mockRestore()
      vi.useRealTimers()
    }
  },

  async firstDeviceConnectHiddenRefreshCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params

    return await runPollScenario({
      intervalMs,
      run: async ({ service }) => {
        await service.start()
        const afterStart = service.readRefreshCount()

        emitConnectedDevices({ count: 1 })
        await flushAsyncWork()
        const afterFirstDevice = service.readRefreshCount()

        await advanceScenarioMs({ ms: intervalMs * 2 })
        const afterAdvance = service.readRefreshCount()

        return [afterStart, afterFirstDevice, afterAdvance]
      },
    })
  },

  async firstDeviceConnectWhilePausedRefreshCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params

    return await runPollScenario({
      intervalMs,
      run: async ({ service, settings }) => {
        settings.isSessionsAutoRefreshPaused = true
        await service.start()
        const afterStart = service.readRefreshCount()

        emitConnectedDevices({ count: 1 })
        await flushAsyncWork()
        const afterFirstDevice = service.readRefreshCount()

        await advanceScenarioMs({ ms: intervalMs * 2 })
        const afterAdvance = service.readRefreshCount()

        return [afterStart, afterFirstDevice, afterAdvance]
      },
    })
  },

  async idleBackoffRefreshCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params

    return await runPollScenario({
      intervalMs,
      run: async ({ service }) => {
        emitConnectedDevices({ count: 1 })
        await service.start()
        const afterStart = service.readRefreshCount()

        await advanceScenarioMs({ ms: intervalMs })
        const afterFirstInterval = service.readRefreshCount()

        await advanceScenarioMs({ ms: intervalMs })
        const afterSecondInterval = service.readRefreshCount()

        await advanceScenarioMs({ ms: intervalMs })
        const afterThirdInterval = service.readRefreshCount()

        await advanceScenarioMs({ ms: intervalMs * 2 })
        const afterBackoffInterval = service.readRefreshCount()

        return [afterStart, afterFirstInterval, afterSecondInterval, afterThirdInterval, afterBackoffInterval]
      },
    })
  },

  async keyOrderSnapshotEmissionCounts(params: { firstFetchedAt: number; secondFetchedAt: number }): Promise<{
    emittedFetchedCount: number
    emittedSnapshotCount: number
  }> {
    const { firstFetchedAt, secondFetchedAt } = params

    return await runSnapshotEmissionScenario({
      run: async ({ service }) => {
        service.stageSnapshot({
          snapshot: {
            fetchedAt: firstFetchedAt,
            sessions: [resolveScenarioSession({ status: SessionStatusMapper.BUSY })],
            unreachableHosts: [],
          },
        })
        await service.refreshNow()
        service.stageSnapshot({
          snapshot: {
            fetchedAt: secondFetchedAt,
            sessions: [resolveScenarioSessionScrambledKeys({ status: SessionStatusMapper.BUSY })],
            unreachableHosts: [],
          },
        })
        await service.refreshNow()

        return {
          emittedFetchedCount: service.emittedFetchedAts.length,
          emittedSnapshotCount: service.emittedSnapshotFetchedAts.length,
        }
      },
    })
  },

  async lastDeviceDisconnectHiddenRefreshCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params

    return await runPollScenario({
      intervalMs,
      run: async ({ service }) => {
        emitConnectedDevices({ count: 1 })
        await service.start()
        const afterConnectedStart = service.readRefreshCount()

        await advanceScenarioMs({ ms: intervalMs })
        const afterFirstInterval = service.readRefreshCount()

        emitConnectedDevices({ count: 0 })
        await advanceScenarioMs({ ms: intervalMs * 2 })
        const afterDisconnectAdvance = service.readRefreshCount()

        return [afterConnectedStart, afterFirstInterval, afterDisconnectAdvance]
      },
    })
  },

  async lastDeviceLeftDuringInFlightRefreshCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params
    const settings = resolveScenarioSettings({ intervalMs })
    const fetchSpy = vi.spyOn(settingsRepoSingleton(), 'fetch').mockReturnValue(settings)
    vi.useFakeTimers()
    const service = new ProbeSessionsPollService()

    try {
      await service.start()
      emitConnectedDevices({ count: 1 })
      const afterConnectWhileInFlight = service.readRefreshCount()

      emitConnectedDevices({ count: 0 })
      await flushAsyncWork()
      const afterRefreshCompletedWhileDisabled = service.readRefreshCount()

      await advanceScenarioMs({ ms: intervalMs * 2 })
      const afterAdvance = service.readRefreshCount()

      return [afterConnectWhileInFlight, afterRefreshCompletedWhileDisabled, afterAdvance]
    } finally {
      service.disposeSubscriptions()
      service.stop()
      fetchSpy.mockRestore()
      vi.useRealTimers()
    }
  },

  async latestSnapshotAfterUnchangedRefresh(params: { firstFetchedAt: number; secondFetchedAt: number }): Promise<{
    emittedSnapshotCount: number
    latestSnapshotFetchedAt: number
  }> {
    const { firstFetchedAt, secondFetchedAt } = params

    return await runSnapshotEmissionScenario({
      run: async ({ service }) => {
        const session = resolveScenarioSession({ status: SessionStatusMapper.BUSY })
        service.stageSnapshot({
          snapshot: { fetchedAt: firstFetchedAt, sessions: [session], unreachableHosts: [] },
        })
        await service.refreshNow()
        service.stageSnapshot({
          snapshot: { fetchedAt: secondFetchedAt, sessions: [session], unreachableHosts: [] },
        })
        await service.refreshNow()

        return {
          emittedSnapshotCount: service.emittedSnapshotFetchedAts.length,
          // -1 is the sentinel for a missing snapshot, so the term fails loudly
          // instead of silently accepting undefined.
          latestSnapshotFetchedAt: service.getSnapshot()?.fetchedAt ?? -1,
        }
      },
    })
  },

  async manualRefreshJoiningInFlightTimerRefreshCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params
    const settings = resolveScenarioSettings({ intervalMs })
    const fetchSpy = vi.spyOn(settingsRepoSingleton(), 'fetch').mockReturnValue(settings)
    vi.useFakeTimers()
    const service = new DeferredFetchProbeSessionsPollService()

    try {
      // The first poll is the start refresh, the second is a timer refresh
      // held in flight, then the manual refreshNow resets the count and joins
      // the held refresh: the timer path (the owner) reschedules after the
      // fetch resolves, and it must use the reset count so the next timer
      // fires one base interval later.
      emitConnectedDevices({ count: 1 })
      void service.start()
      service.releaseFetch()
      await flushAsyncWork()
      const afterStart = service.readFetchCount()

      await advanceScenarioMs({ ms: intervalMs })
      const afterTimerPollStarted = service.readFetchCount()

      void service.refreshNow()
      service.releaseFetch()
      await flushAsyncWork()
      const afterJoinedRefresh = service.readFetchCount()

      await advanceScenarioMs({ ms: intervalMs })
      const afterNextInterval = service.readFetchCount()

      service.releaseFetch()
      await flushAsyncWork()

      return [afterStart, afterTimerPollStarted, afterJoinedRefresh, afterNextInterval]
    } finally {
      service.disposeSubscriptions()
      service.stop()
      fetchSpy.mockRestore()
      vi.useRealTimers()
    }
  },

  async pausedBackoffArmsNoTimerRefreshCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params

    return await runPollScenario({
      intervalMs,
      run: async ({ service, settings }) => {
        emitConnectedDevices({ count: 1 })
        await service.start()
        const afterStart = service.readRefreshCount()

        await advanceScenarioMs({ ms: intervalMs * 2 })
        const afterTwoIntervals = service.readRefreshCount()

        emitSettingsSaved({
          settings: resolveNextSettings({ settings, update: { isSessionsAutoRefreshPaused: true } }),
        })
        await flushAsyncWork()
        const afterPauseSave = service.readRefreshCount()

        await advanceScenarioMs({ ms: intervalMs * 5 })
        const afterAdvance = service.readRefreshCount()

        return [afterStart, afterTwoIntervals, afterPauseSave, afterAdvance]
      },
    })
  },

  async screenLockUnlockFreshResumeRefreshCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params
    const settings = resolveScenarioSettings({ intervalMs })
    const fetchSpy = vi.spyOn(settingsRepoSingleton(), 'fetch').mockReturnValue(settings)
    vi.useFakeTimers()
    const service = new FreshSnapshotProbeSessionsPollService()

    try {
      await service.start()
      service.setWindowVisibility({ isVisible: true })
      await flushAsyncWork()
      const afterShow = service.readRefreshCount()

      service.setScreenIsLocked({ isLocked: true })
      await advanceScenarioMs({ ms: 400 })
      const afterLockedAdvance = service.readRefreshCount()

      service.setScreenIsLocked({ isLocked: false })
      await flushAsyncWork()
      const afterUnlock = service.readRefreshCount()

      await advanceScenarioMs({ ms: intervalMs - 400 })
      const afterRemainderAdvance = service.readRefreshCount()

      return [afterShow, afterLockedAdvance, afterUnlock, afterRemainderAdvance]
    } finally {
      service.disposeSubscriptions()
      service.stop()
      fetchSpy.mockRestore()
      vi.useRealTimers()
    }
  },

  async screenLockVisibleStopsRefreshCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params

    return await runPollScenario({
      intervalMs,
      run: async ({ service }) => {
        await service.start()
        service.setWindowVisibility({ isVisible: true })
        await flushAsyncWork()
        const afterShow = service.readRefreshCount()

        service.setScreenIsLocked({ isLocked: true })
        await advanceScenarioMs({ ms: intervalMs * 2 })
        const afterLockedAdvance = service.readRefreshCount()

        service.setScreenIsLocked({ isLocked: false })
        await flushAsyncWork()
        const afterUnlock = service.readRefreshCount()

        await advanceScenarioMs({ ms: intervalMs })
        const afterUnlockAdvance = service.readRefreshCount()

        return [afterShow, afterLockedAdvance, afterUnlock, afterUnlockAdvance]
      },
    })
  },

  async screenLockWithDeviceConnectedRefreshCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params

    return await runPollScenario({
      intervalMs,
      run: async ({ service }) => {
        emitConnectedDevices({ count: 1 })
        await service.start()
        const afterConnectedStart = service.readRefreshCount()

        service.setScreenIsLocked({ isLocked: true })
        await flushAsyncWork()
        const afterLock = service.readRefreshCount()

        await advanceScenarioMs({ ms: intervalMs })
        const afterFirstInterval = service.readRefreshCount()

        service.setScreenIsLocked({ isLocked: false })
        await flushAsyncWork()
        const afterUnlock = service.readRefreshCount()

        await advanceScenarioMs({ ms: intervalMs })
        const afterSecondInterval = service.readRefreshCount()

        return [afterConnectedStart, afterLock, afterFirstInterval, afterUnlock, afterSecondInterval]
      },
    })
  },

  async serverEnabledHiddenMatrixRefreshCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params

    return await runPollScenario({
      intervalMs,
      run: async ({ service, settings }) => {
        settings.isMobileServerEnabled = true
        emitConnectedDevices({ count: 1 })
        await service.start()
        const afterHiddenStart = service.readRefreshCount()

        await advanceScenarioMs({ ms: intervalMs * 2 })
        const afterHiddenAdvance = service.readRefreshCount()

        service.setWindowVisibility({ isVisible: false })
        await advanceScenarioMs({ ms: intervalMs * 2 })
        const afterStillHiddenAdvance = service.readRefreshCount()

        return [afterHiddenStart, afterHiddenAdvance, afterStillHiddenAdvance]
      },
    })
  },

  async serverEnabledZeroDevicesStartRefreshCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params

    return await runPollScenario({
      intervalMs,
      run: async ({ service, settings }) => {
        settings.isMobileServerEnabled = true
        await service.start()
        const afterHiddenStart = service.readRefreshCount()

        await advanceScenarioMs({ ms: intervalMs * 2 })
        const afterHiddenAdvance = service.readRefreshCount()

        return [afterHiddenStart, afterHiddenAdvance]
      },
    })
  },

  async serverToggleMatrixRefreshCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params

    return await runPollScenario({
      intervalMs,
      run: async ({ service, settings }) => {
        await service.start()
        const afterDisabledStart = service.readRefreshCount()

        settings.isMobileServerEnabled = true
        emitConnectedDevices({ count: 1 })
        emitSettingsSaved({ settings })
        await flushAsyncWork()
        const afterEnabledSave = service.readRefreshCount()

        await advanceScenarioMs({ ms: intervalMs * 2 })
        const afterEnabledAdvance = service.readRefreshCount()

        settings.isMobileServerEnabled = false
        emitConnectedDevices({ count: 0 })
        emitSettingsSaved({ settings })
        await flushAsyncWork()
        const afterDisabledSave = service.readRefreshCount()

        await advanceScenarioMs({ ms: intervalMs * 2 })
        const afterDisabledAdvance = service.readRefreshCount()

        return [afterDisabledStart, afterEnabledSave, afterEnabledAdvance, afterDisabledSave, afterDisabledAdvance]
      },
    })
  },

  async settingsSavedIntervalFreshSnapshotRefreshCounts(params: {
    intervalMs: number
    nextIntervalMs: number
  }): Promise<number[]> {
    const { intervalMs, nextIntervalMs } = params
    const settings = resolveScenarioSettings({ intervalMs })
    const fetchSpy = vi.spyOn(settingsRepoSingleton(), 'fetch').mockReturnValue(settings)
    vi.useFakeTimers()
    const service = new FreshSnapshotProbeSessionsPollService()

    try {
      emitConnectedDevices({ count: 1 })
      await service.start()
      const afterConnectedStart = service.readRefreshCount()

      await advanceScenarioMs({ ms: 400 })
      emitSettingsSaved({
        settings: resolveNextSettings({ settings, update: { sessionsRefreshIntervalMs: nextIntervalMs } }),
      })
      await flushAsyncWork()
      const afterIntervalSave = service.readRefreshCount()

      await advanceScenarioMs({ ms: nextIntervalMs - 400 - 1 })
      const beforeNextIntervalBoundary = service.readRefreshCount()

      await advanceScenarioMs({ ms: 1 })
      const atNextIntervalBoundary = service.readRefreshCount()

      return [afterConnectedStart, afterIntervalSave, beforeNextIntervalBoundary, atNextIntervalBoundary]
    } finally {
      service.disposeSubscriptions()
      service.stop()
      fetchSpy.mockRestore()
      vi.useRealTimers()
    }
  },

  async settingsSavedIntervalStaleSnapshotRefreshCounts(params: {
    intervalMs: number
    nextIntervalMs: number
  }): Promise<number[]> {
    const { intervalMs, nextIntervalMs } = params

    return await runPollScenario({
      intervalMs,
      run: async ({ service, settings }) => {
        emitConnectedDevices({ count: 1 })
        await service.start()
        const afterConnectedStart = service.readRefreshCount()

        emitSettingsSaved({
          settings: resolveNextSettings({ settings, update: { sessionsRefreshIntervalMs: nextIntervalMs } }),
        })
        await flushAsyncWork()
        const afterIntervalSave = service.readRefreshCount()

        await advanceScenarioMs({ ms: nextIntervalMs })
        const afterNextIntervalAdvance = service.readRefreshCount()

        return [afterConnectedStart, afterIntervalSave, afterNextIntervalAdvance]
      },
    })
  },

  async settingsSavedPauseToggleRefreshCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params

    return await runPollScenario({
      intervalMs,
      run: async ({ service, settings }) => {
        emitConnectedDevices({ count: 1 })
        await service.start()
        const afterConnectedStart = service.readRefreshCount()

        emitSettingsSaved({
          settings: resolveNextSettings({ settings, update: { isSessionsAutoRefreshPaused: true } }),
        })
        await flushAsyncWork()
        const afterPauseSave = service.readRefreshCount()

        await advanceScenarioMs({ ms: intervalMs * 2 })
        const afterPausedAdvance = service.readRefreshCount()

        emitSettingsSaved({
          settings: resolveNextSettings({ settings, update: { isSessionsAutoRefreshPaused: false } }),
        })
        await flushAsyncWork()
        const afterUnpauseSave = service.readRefreshCount()

        await advanceScenarioMs({ ms: intervalMs })
        const afterUnpauseAdvance = service.readRefreshCount()

        return [afterConnectedStart, afterPauseSave, afterPausedAdvance, afterUnpauseSave, afterUnpauseAdvance]
      },
    })
  },

  async settingsSavedSshHostsWhileDisabledRefreshCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params

    return await runPollScenario({
      intervalMs,
      run: async ({ service, settings }) => {
        await service.start()
        const afterDisabledStart = service.readRefreshCount()

        emitSettingsSaved({
          settings: resolveNextSettings({ settings, update: { sshHosts: resolveChangedSshHosts() } }),
        })
        await flushAsyncWork()
        const afterSshHostsSave = service.readRefreshCount()

        await advanceScenarioMs({ ms: intervalMs * 2 })
        const afterAdvance = service.readRefreshCount()

        return [afterDisabledStart, afterSshHostsSave, afterAdvance]
      },
    })
  },

  async settingsSavedSshHostsWhileEnabledRefreshCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params

    return await runPollScenario({
      intervalMs,
      run: async ({ service, settings }) => {
        emitConnectedDevices({ count: 1 })
        await service.start()
        const afterConnectedStart = service.readRefreshCount()

        emitSettingsSaved({
          settings: resolveNextSettings({ settings, update: { sshHosts: resolveChangedSshHosts() } }),
        })
        await flushAsyncWork()
        const afterSshHostsSave = service.readRefreshCount()

        await advanceScenarioMs({ ms: intervalMs })
        const afterIntervalAdvance = service.readRefreshCount()

        return [afterConnectedStart, afterSshHostsSave, afterIntervalAdvance]
      },
    })
  },

  async settingsSavedUnrelatedFieldRefreshCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params

    return await runPollScenario({
      intervalMs,
      run: async ({ service, settings }) => {
        emitConnectedDevices({ count: 1 })
        await service.start()
        const afterConnectedStart = service.readRefreshCount()

        emitSettingsSaved({
          settings: resolveNextSettings({ settings, update: { soundVolumePercent: 60 } }),
        })
        await flushAsyncWork()
        const afterUnrelatedSave = service.readRefreshCount()

        await advanceScenarioMs({ ms: intervalMs })
        const afterIntervalAdvance = service.readRefreshCount()

        return [afterConnectedStart, afterUnrelatedSave, afterIntervalAdvance]
      },
    })
  },

  async settingsSavedWithUnchangedSettingsRefreshCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params
    const settings = resolveScenarioSettings({ intervalMs })
    const nextSettings = resolveNextSettings({ settings, update: {} })
    const fetchSpy = vi.spyOn(settingsRepoSingleton(), 'fetch').mockReturnValue(settings)
    vi.useFakeTimers()
    const service = new ProbeSessionsPollService()

    try {
      emitConnectedDevices({ count: 1 })
      await service.start()
      const afterConnectedStart = service.readRefreshCount()

      emitSettingsSaved({ settings: nextSettings })
      await flushAsyncWork()
      const afterUnchangedSave = service.readRefreshCount()

      await advanceScenarioMs({ ms: intervalMs })
      const afterIntervalAdvance = service.readRefreshCount()

      return [afterConnectedStart, afterUnchangedSave, afterIntervalAdvance]
    } finally {
      service.disposeSubscriptions()
      service.stop()
      fetchSpy.mockRestore()
      vi.useRealTimers()
    }
  },

  async snapBackRefreshCounts(params: { intervalMs: number; snapBack: string }): Promise<number[]> {
    const { intervalMs, snapBack } = params
    const settings = resolveScenarioSettings({ intervalMs })
    const fetchSpy = vi.spyOn(settingsRepoSingleton(), 'fetch').mockReturnValue(settings)
    vi.useFakeTimers()
    const service = new FreshSnapshotProbeSessionsPollService()

    try {
      // Manual and show run on a connected device with a hidden window;
      // connect and unlock run on a visible window without a device.
      switch (snapBack) {
        case 'connect':
        case 'unlock': {
          await service.start()
          service.setWindowVisibility({ isVisible: true })
          await flushAsyncWork()
          break
        }
        default: {
          emitConnectedDevices({ count: 1 })
          await service.start()
          break
        }
      }
      const afterStart = service.readRefreshCount()

      // Three idle polls trip the backoff: the next poll is armed at the
      // tripled interval after this advance.
      await advanceScenarioMs({ ms: intervalMs * 2 })
      const afterTwoIntervals = service.readRefreshCount()

      switch (snapBack) {
        case 'connect': {
          service.setWindowVisibility({ isVisible: false })
          await advanceScenarioMs({ ms: 500 })
          emitConnectedDevices({ count: 1 })
          await flushAsyncWork()
          break
        }
        case 'manual': {
          await service.refreshNow()
          break
        }
        case 'show': {
          service.setWindowVisibility({ isVisible: true })
          await flushAsyncWork()
          break
        }
        default: {
          service.setScreenIsLocked({ isLocked: true })
          await advanceScenarioMs({ ms: 500 })
          service.setScreenIsLocked({ isLocked: false })
          await flushAsyncWork()
          break
        }
      }
      const afterSnapBack = service.readRefreshCount()

      await advanceScenarioMs({ ms: intervalMs })
      const afterNextInterval = service.readRefreshCount()

      await advanceScenarioMs({ ms: intervalMs })
      const afterSecondInterval = service.readRefreshCount()

      return [afterStart, afterTwoIntervals, afterSnapBack, afterNextInterval, afterSecondInterval]
    } finally {
      service.disposeSubscriptions()
      service.stop()
      fetchSpy.mockRestore()
      vi.useRealTimers()
    }
  },

  async suspendDuringInFlightRefreshCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params
    const settings = resolveScenarioSettings({ intervalMs })
    const fetchSpy = vi.spyOn(settingsRepoSingleton(), 'fetch').mockReturnValue(settings)
    vi.useFakeTimers()
    const service = new ProbeSessionsPollService()

    try {
      await service.start()
      emitConnectedDevices({ count: 1 })
      const afterConnectWhileInFlight = service.readRefreshCount()

      service.handleSystemSuspend()
      await flushAsyncWork()
      const afterSuspendedCompletion = service.readRefreshCount()

      await advanceScenarioMs({ ms: intervalMs * 2 })
      const afterAdvance = service.readRefreshCount()

      return [afterConnectWhileInFlight, afterSuspendedCompletion, afterAdvance]
    } finally {
      service.disposeSubscriptions()
      service.stop()
      fetchSpy.mockRestore()
      vi.useRealTimers()
    }
  },

  async systemResumeBackoffResetRefreshCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params
    const settings = resolveScenarioSettings({ intervalMs })
    const fetchSpy = vi.spyOn(settingsRepoSingleton(), 'fetch').mockReturnValue(settings)
    vi.useFakeTimers()
    const service = new FreshSnapshotProbeSessionsPollService()

    try {
      // Three idle polls trip the backoff, then the suspend clears the timer
      // and the resume resets the idle count: the poll after the resume fires
      // one base interval later and the base cadence continues.
      emitConnectedDevices({ count: 1 })
      await service.start()
      const afterStart = service.readRefreshCount()

      await advanceScenarioMs({ ms: intervalMs * 2 })
      const afterTwoIntervals = service.readRefreshCount()

      service.handleSystemSuspend()
      service.handleSystemResume()
      await flushAsyncWork()
      const afterResume = service.readRefreshCount()

      await advanceScenarioMs({ ms: intervalMs })
      const afterResumeInterval = service.readRefreshCount()

      await advanceScenarioMs({ ms: intervalMs })
      const afterSecondInterval = service.readRefreshCount()

      return [afterStart, afterTwoIntervals, afterResume, afterResumeInterval, afterSecondInterval]
    } finally {
      service.disposeSubscriptions()
      service.stop()
      fetchSpy.mockRestore()
      vi.useRealTimers()
    }
  },

  async systemResumeFreshSnapshotRefreshCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params
    const settings = resolveScenarioSettings({ intervalMs })
    const fetchSpy = vi.spyOn(settingsRepoSingleton(), 'fetch').mockReturnValue(settings)
    vi.useFakeTimers()
    const service = new FreshSnapshotProbeSessionsPollService()

    try {
      emitConnectedDevices({ count: 1 })
      await service.start()
      const afterConnectedStart = service.readRefreshCount()

      service.handleSystemSuspend()
      await advanceScenarioMs({ ms: 400 })
      const afterSuspendedAdvance = service.readRefreshCount()

      service.handleSystemResume()
      await flushAsyncWork()
      const afterResume = service.readRefreshCount()

      await advanceScenarioMs({ ms: intervalMs - 400 })
      const afterRemainderAdvance = service.readRefreshCount()

      return [afterConnectedStart, afterSuspendedAdvance, afterResume, afterRemainderAdvance]
    } finally {
      service.disposeSubscriptions()
      service.stop()
      fetchSpy.mockRestore()
      vi.useRealTimers()
    }
  },

  async systemResumeStaleSnapshotRefreshCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params

    return await runPollScenario({
      intervalMs,
      run: async ({ service }) => {
        emitConnectedDevices({ count: 1 })
        await service.start()
        await advanceScenarioMs({ ms: intervalMs })
        const afterFirstInterval = service.readRefreshCount()

        service.handleSystemSuspend()
        const afterSuspend = service.readRefreshCount()

        service.handleSystemResume()
        await flushAsyncWork()
        const afterResume = service.readRefreshCount()

        await advanceScenarioMs({ ms: intervalMs })
        const afterResumeAdvance = service.readRefreshCount()

        return [afterFirstInterval, afterSuspend, afterResume, afterResumeAdvance]
      },
    })
  },

  async systemResumeWhileLockedRefreshCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params

    return await runPollScenario({
      intervalMs,
      run: async ({ service }) => {
        await service.start()
        service.setWindowVisibility({ isVisible: true })
        await flushAsyncWork()
        const afterShow = service.readRefreshCount()

        service.setScreenIsLocked({ isLocked: true })
        service.handleSystemSuspend()
        service.handleSystemResume()
        await advanceScenarioMs({ ms: intervalMs })
        const afterResumeWhileLocked = service.readRefreshCount()

        service.setScreenIsLocked({ isLocked: false })
        await flushAsyncWork()
        const afterUnlock = service.readRefreshCount()

        await advanceScenarioMs({ ms: intervalMs })
        const afterUnlockAdvance = service.readRefreshCount()

        return [afterShow, afterResumeWhileLocked, afterUnlock, afterUnlockAdvance]
      },
    })
  },

  async systemSuspendHiddenRefreshCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params

    return await runPollScenario({
      intervalMs,
      run: async ({ service }) => {
        emitConnectedDevices({ count: 1 })
        await service.start()
        const afterConnectedStart = service.readRefreshCount()

        await advanceScenarioMs({ ms: intervalMs })
        const afterFirstInterval = service.readRefreshCount()

        service.handleSystemSuspend()
        await advanceScenarioMs({ ms: intervalMs * 2 })
        const afterSuspendAdvance = service.readRefreshCount()

        return [afterConnectedStart, afterFirstInterval, afterSuspendAdvance]
      },
    })
  },

  async unchangedSnapshotEmissionCounts(params: { firstFetchedAt: number; secondFetchedAt: number }): Promise<{
    emittedFetchedAts: number[]
    emittedSnapshotCount: number
  }> {
    const { firstFetchedAt, secondFetchedAt } = params

    return await runSnapshotEmissionScenario({
      run: async ({ service }) => {
        service.stageSnapshot({ snapshot: { fetchedAt: firstFetchedAt, sessions: [], unreachableHosts: [] } })
        await service.refreshNow()
        service.stageSnapshot({ snapshot: { fetchedAt: secondFetchedAt, sessions: [], unreachableHosts: [] } })
        await service.refreshNow()

        return {
          emittedFetchedAts: [...service.emittedFetchedAts],
          emittedSnapshotCount: service.emittedSnapshotFetchedAts.length,
        }
      },
    })
  },

  async windowShowHideWithDeviceConnectedRefreshCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params
    const settings = resolveScenarioSettings({ intervalMs })
    const fetchSpy = vi.spyOn(settingsRepoSingleton(), 'fetch').mockReturnValue(settings)
    vi.useFakeTimers()
    const service = new FreshSnapshotProbeSessionsPollService()

    try {
      emitConnectedDevices({ count: 1 })
      await service.start()
      const afterConnectedStart = service.readRefreshCount()

      service.setWindowVisibility({ isVisible: true })
      await flushAsyncWork()
      const afterShow = service.readRefreshCount()

      service.setWindowVisibility({ isVisible: false })
      await flushAsyncWork()
      const afterHide = service.readRefreshCount()

      await advanceScenarioMs({ ms: intervalMs })
      const afterIntervalAdvance = service.readRefreshCount()

      return [afterConnectedStart, afterShow, afterHide, afterIntervalAdvance]
    } finally {
      service.disposeSubscriptions()
      service.stop()
      fetchSpy.mockRestore()
      vi.useRealTimers()
    }
  },

  async windowVisibilityMatrixRefreshCounts(params: { intervalMs: number }): Promise<number[]> {
    const { intervalMs } = params

    return await runPollScenario({
      intervalMs,
      run: async ({ service }) => {
        await service.start()
        const afterHiddenStart = service.readRefreshCount()

        service.setWindowVisibility({ isVisible: true })
        await flushAsyncWork()
        const afterVisible = service.readRefreshCount()

        await advanceScenarioMs({ ms: intervalMs * 2 })
        const afterVisibleAdvance = service.readRefreshCount()

        service.setWindowVisibility({ isVisible: false })
        await advanceScenarioMs({ ms: intervalMs * 2 })
        const afterHiddenAdvance = service.readRefreshCount()

        return [afterHiddenStart, afterVisible, afterVisibleAdvance, afterHiddenAdvance]
      },
    })
  },
}
