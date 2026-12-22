import { vi } from 'vitest'

// The fake electron mock: a powerMonitor backed by an on/off listener registry
// the scenarios emit into, and a net whose isOnline the scenarios flip. The
// state lives in vi.hoisted so the vi.mock factory can reach it.
const electronMock = vi.hoisted(() => {
  const powerMonitorListenersByEvent = new Map<string, Set<() => void>>()
  const electronState = { isOnline: true }

  return {
    emitPowerEvent: (params: { event: string }): void => {
      const listeners = powerMonitorListenersByEvent.get(params.event)

      if (listeners === undefined) {
        return
      }

      listeners.forEach((listener) => {
        listener()
      })
    },
    powerMonitorListenerCount: (params: { event: string }): number => {
      return powerMonitorListenersByEvent.get(params.event)?.size ?? 0
    },
    registerPowerMonitorListener: (params: { event: string; listener: () => void }): void => {
      const listeners = powerMonitorListenersByEvent.get(params.event) ?? new Set<() => void>()
      listeners.add(params.listener)
      powerMonitorListenersByEvent.set(params.event, listeners)
    },
    removePowerMonitorListener: (params: { event: string; listener: () => void }): void => {
      powerMonitorListenersByEvent.get(params.event)?.delete(params.listener)
    },
    reset: (): void => {
      powerMonitorListenersByEvent.clear()
      electronState.isOnline = true
    },
    resolveIsOnline: (): boolean => {
      return electronState.isOnline
    },
    setOnline: (params: { isOnline: boolean }): void => {
      electronState.isOnline = params.isOnline
    },
  }
})

vi.mock('electron', () => {
  return {
    app: { getPath: (): string => '/tmp/usage-pulse-power-events-contract' },
    net: {
      isOnline: (): boolean => {
        return electronMock.resolveIsOnline()
      },
    },
    powerMonitor: {
      off: (event: string, listener: () => void): void => {
        electronMock.removePowerMonitorListener({ event, listener })
      },
      on: (event: string, listener: () => void): void => {
        electronMock.registerPowerMonitorListener({ event, listener })
      },
    },
  }
})

import { PowerEventsLifeCycle } from '#src/main/app-boot/life-cycle/power-events-life-cycle'
import { remoteUsageServiceSingleton } from '#src/main/business/service/remote-usage-service-singleton'
import { sessionsPollServiceSingleton } from '#src/main/business/service/sessions/poll-service-singleton'
import { sessionsSshServiceSingleton } from '#src/main/business/service/sessions/ssh-service-singleton'
import { usagePollServiceSingleton } from '#src/main/business/service/usage-poll-service-singleton'

type PowerEventsStepCounts = {
  closeControlMastersCallCount: number
  reconnectCallCount: number
  sessionsHandleSystemResumeCallCount: number
  sessionsHandleSystemSuspendCallCount: number
  sessionsSetScreenIsLockedFlags: boolean[]
  usageHandleSystemResumeCallCount: number
  usageHandleSystemSuspendCallCount: number
  usageSetScreenIsLockedFlags: boolean[]
}

type PowerEventsResumeSteps = {
  closeControlMastersCallCount: number
  reconnectCallCount: number
  sessionsResumeCallCount: number
  usageResumeCallCount: number
}

const flushAsyncWork = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(0)
}

const advanceScenarioMs = async (params: { ms: number }): Promise<void> => {
  const { ms } = params
  await vi.advanceTimersByTimeAsync(ms)
}

// The spies no-op the real poll, ssh and remote usage singletons (the real
// resume steps would poll providers), counting every step call instead, and
// the lifecycle itself runs against the mocked electron powerMonitor and net.
const runPowerEventsScenario = async <RESULT>(params: {
  deferCloseControlMasters?: boolean
  doesReconnectThrow?: boolean
  run: (params: {
    emitPowerEvent: (params: { event: string }) => void
    lifecycle: PowerEventsLifeCycle
    readStepCounts: () => PowerEventsStepCounts
    resolveCloseControlMasters: () => void
    setOnline: (params: { isOnline: boolean }) => void
  }) => Promise<RESULT>
}): Promise<RESULT> => {
  const { deferCloseControlMasters = false, doesReconnectThrow = false, run } = params
  vi.useFakeTimers()
  electronMock.reset()
  const state: PowerEventsStepCounts = {
    closeControlMastersCallCount: 0,
    reconnectCallCount: 0,
    sessionsHandleSystemResumeCallCount: 0,
    sessionsHandleSystemSuspendCallCount: 0,
    sessionsSetScreenIsLockedFlags: [],
    usageHandleSystemResumeCallCount: 0,
    usageHandleSystemSuspendCallCount: 0,
    usageSetScreenIsLockedFlags: [],
  }
  const closeControlMastersRelease = {
    resolve: (): void => {
      return undefined
    },
  }
  const spies = [
    vi.spyOn(remoteUsageServiceSingleton(), 'reconnect').mockImplementation(() => {
      state.reconnectCallCount += 1

      if (doesReconnectThrow) {
        throw new Error('scenario reconnect failure')
      }
    }),
    vi.spyOn(sessionsPollServiceSingleton(), 'handleSystemResume').mockImplementation(() => {
      state.sessionsHandleSystemResumeCallCount += 1
    }),
    vi.spyOn(sessionsPollServiceSingleton(), 'handleSystemSuspend').mockImplementation(() => {
      state.sessionsHandleSystemSuspendCallCount += 1
    }),
    vi
      .spyOn(sessionsPollServiceSingleton(), 'setScreenIsLocked')
      .mockImplementation((callParams: { isLocked: boolean }) => {
        state.sessionsSetScreenIsLockedFlags.push(callParams.isLocked)
      }),
    vi.spyOn(usagePollServiceSingleton(), 'handleSystemResume').mockImplementation(() => {
      state.usageHandleSystemResumeCallCount += 1
    }),
    vi.spyOn(usagePollServiceSingleton(), 'handleSystemSuspend').mockImplementation(() => {
      state.usageHandleSystemSuspendCallCount += 1
    }),
    vi
      .spyOn(usagePollServiceSingleton(), 'setScreenIsLocked')
      .mockImplementation((callParams: { isLocked: boolean }) => {
        state.usageSetScreenIsLockedFlags.push(callParams.isLocked)
      }),
    vi.spyOn(sessionsSshServiceSingleton(), 'closeControlMasters').mockImplementation(() => {
      state.closeControlMastersCallCount += 1

      if (!deferCloseControlMasters) {
        return Promise.resolve()
      }

      return new Promise<void>((resolve) => {
        closeControlMastersRelease.resolve = resolve
      })
    }),
  ]
  const lifecycle = new PowerEventsLifeCycle()

  try {
    await lifecycle.create()

    return await run({
      emitPowerEvent: electronMock.emitPowerEvent,
      lifecycle,
      readStepCounts: (): PowerEventsStepCounts => {
        return {
          closeControlMastersCallCount: state.closeControlMastersCallCount,
          reconnectCallCount: state.reconnectCallCount,
          sessionsHandleSystemResumeCallCount: state.sessionsHandleSystemResumeCallCount,
          sessionsHandleSystemSuspendCallCount: state.sessionsHandleSystemSuspendCallCount,
          sessionsSetScreenIsLockedFlags: [...state.sessionsSetScreenIsLockedFlags],
          usageHandleSystemResumeCallCount: state.usageHandleSystemResumeCallCount,
          usageHandleSystemSuspendCallCount: state.usageHandleSystemSuspendCallCount,
          usageSetScreenIsLockedFlags: [...state.usageSetScreenIsLockedFlags],
        }
      },
      resolveCloseControlMasters: (): void => {
        closeControlMastersRelease.resolve()
      },
      setOnline: electronMock.setOnline,
    })
  } finally {
    await lifecycle.destroy()
    spies.forEach((spy) => {
      spy.mockRestore()
    })
    vi.useRealTimers()
    electronMock.reset()
  }
}

const projectResumeSteps = (counts: PowerEventsStepCounts): PowerEventsResumeSteps => {
  return {
    closeControlMastersCallCount: counts.closeControlMastersCallCount,
    reconnectCallCount: counts.reconnectCallCount,
    sessionsResumeCallCount: counts.sessionsHandleSystemResumeCallCount,
    usageResumeCallCount: counts.usageHandleSystemResumeCallCount,
  }
}

export const powerEventsLifeCycleContractHarness = {
  async eventsAfterDestroyStepCallCounts(): Promise<{
    closeControlMastersCallCount: number
    lockScreenListenerCount: number
    reconnectCallCount: number
    resumeListenerCount: number
    sessionsHandleSystemResumeCallCount: number
    sessionsHandleSystemSuspendCallCount: number
    suspendListenerCount: number
    unlockScreenListenerCount: number
    usageHandleSystemResumeCallCount: number
    usageHandleSystemSuspendCallCount: number
  }> {
    return await runPowerEventsScenario({
      run: async ({ emitPowerEvent, lifecycle, readStepCounts }) => {
        await lifecycle.destroy()
        emitPowerEvent({ event: 'lock-screen' })
        emitPowerEvent({ event: 'resume' })
        emitPowerEvent({ event: 'suspend' })
        emitPowerEvent({ event: 'unlock-screen' })
        await advanceScenarioMs({ ms: 60_000 })
        const counts = readStepCounts()

        return {
          closeControlMastersCallCount: counts.closeControlMastersCallCount,
          lockScreenListenerCount: electronMock.powerMonitorListenerCount({ event: 'lock-screen' }),
          reconnectCallCount: counts.reconnectCallCount,
          resumeListenerCount: electronMock.powerMonitorListenerCount({ event: 'resume' }),
          sessionsHandleSystemResumeCallCount: counts.sessionsHandleSystemResumeCallCount,
          sessionsHandleSystemSuspendCallCount: counts.sessionsHandleSystemSuspendCallCount,
          suspendListenerCount: electronMock.powerMonitorListenerCount({ event: 'suspend' }),
          unlockScreenListenerCount: electronMock.powerMonitorListenerCount({ event: 'unlock-screen' }),
          usageHandleSystemResumeCallCount: counts.usageHandleSystemResumeCallCount,
          usageHandleSystemSuspendCallCount: counts.usageHandleSystemSuspendCallCount,
        }
      },
    })
  },

  async lockUnlockScreenFlags(): Promise<{
    sessionsSetScreenIsLockedFlags: boolean[]
    usageSetScreenIsLockedFlags: boolean[]
  }> {
    return await runPowerEventsScenario({
      run: async ({ emitPowerEvent, readStepCounts }) => {
        emitPowerEvent({ event: 'lock-screen' })
        emitPowerEvent({ event: 'unlock-screen' })
        await flushAsyncWork()
        const counts = readStepCounts()

        return {
          sessionsSetScreenIsLockedFlags: counts.sessionsSetScreenIsLockedFlags,
          usageSetScreenIsLockedFlags: counts.usageSetScreenIsLockedFlags,
        }
      },
    })
  },

  async resumeOfflineForGoodStepCallCounts(): Promise<PowerEventsResumeSteps[]> {
    return await runPowerEventsScenario({
      run: async ({ emitPowerEvent, readStepCounts, setOnline }) => {
        emitPowerEvent({ event: 'resume' })
        setOnline({ isOnline: false })
        await advanceScenarioMs({ ms: 5_000 })
        const afterResumeDelay = readStepCounts()

        await advanceScenarioMs({ ms: 29_999 })
        const beforeOnlineWaitOver = readStepCounts()

        await advanceScenarioMs({ ms: 1 })
        const afterOnlineWaitOver = readStepCounts()

        return [
          projectResumeSteps(afterResumeDelay),
          projectResumeSteps(beforeOnlineWaitOver),
          projectResumeSteps(afterOnlineWaitOver),
        ]
      },
    })
  },

  async resumeOfflineThenOnlineStepCallCounts(): Promise<PowerEventsResumeSteps[]> {
    return await runPowerEventsScenario({
      run: async ({ emitPowerEvent, readStepCounts, setOnline }) => {
        emitPowerEvent({ event: 'resume' })
        await advanceScenarioMs({ ms: 4_999 })
        const beforeResumeDelay = readStepCounts()

        setOnline({ isOnline: false })
        await advanceScenarioMs({ ms: 1 })
        const afterResumeDelayOffline = readStepCounts()

        await advanceScenarioMs({ ms: 1_999 })
        const beforeOnlinePollTick = readStepCounts()

        setOnline({ isOnline: true })
        await advanceScenarioMs({ ms: 1 })
        const afterOnlinePollTick = readStepCounts()

        return [
          projectResumeSteps(beforeResumeDelay),
          projectResumeSteps(afterResumeDelayOffline),
          projectResumeSteps(beforeOnlinePollTick),
          projectResumeSteps(afterOnlinePollTick),
        ]
      },
    })
  },

  async resumeOnlineStepCallCounts(): Promise<PowerEventsResumeSteps[]> {
    return await runPowerEventsScenario({
      run: async ({ emitPowerEvent, readStepCounts }) => {
        emitPowerEvent({ event: 'resume' })
        await advanceScenarioMs({ ms: 4_999 })
        const beforeResumeDelay = readStepCounts()

        await advanceScenarioMs({ ms: 1 })
        const afterResumeDelay = readStepCounts()

        return [projectResumeSteps(beforeResumeDelay), projectResumeSteps(afterResumeDelay)]
      },
    })
  },

  async resumeWithFailingReconnectStepCallCounts(): Promise<PowerEventsResumeSteps> {
    return await runPowerEventsScenario({
      doesReconnectThrow: true,
      run: async ({ emitPowerEvent, readStepCounts }) => {
        emitPowerEvent({ event: 'resume' })
        await advanceScenarioMs({ ms: 5_000 })

        return projectResumeSteps(readStepCounts())
      },
    })
  },

  async secondResumeDuringOnlineWaitStepCallCounts(): Promise<PowerEventsResumeSteps[]> {
    return await runPowerEventsScenario({
      run: async ({ emitPowerEvent, readStepCounts, setOnline }) => {
        setOnline({ isOnline: false })
        emitPowerEvent({ event: 'resume' })
        await advanceScenarioMs({ ms: 5_000 })
        const afterFirstDelayOffline = readStepCounts()

        emitPowerEvent({ event: 'resume' })
        setOnline({ isOnline: true })
        await advanceScenarioMs({ ms: 4_999 })
        const beforeSecondDelay = readStepCounts()

        await advanceScenarioMs({ ms: 1 })
        const afterSecondDelay = readStepCounts()

        return [
          projectResumeSteps(afterFirstDelayOffline),
          projectResumeSteps(beforeSecondDelay),
          projectResumeSteps(afterSecondDelay),
        ]
      },
    })
  },

  async suspendDuringCloseControlMastersStepCallCounts(): Promise<{
    closeControlMastersCallCount: number
    reconnectCallCount: number
    sessionsResumeCallCount: number
    sessionsSuspendCallCount: number
    usageResumeCallCount: number
    usageSuspendCallCount: number
  }> {
    return await runPowerEventsScenario({
      deferCloseControlMasters: true,
      run: async ({ emitPowerEvent, readStepCounts, resolveCloseControlMasters }) => {
        emitPowerEvent({ event: 'resume' })
        await advanceScenarioMs({ ms: 5_000 })
        const afterResumeDelay = readStepCounts()

        emitPowerEvent({ event: 'suspend' })
        resolveCloseControlMasters()
        await flushAsyncWork()
        const afterSuspendAndRelease = readStepCounts()

        return {
          closeControlMastersCallCount: afterResumeDelay.closeControlMastersCallCount,
          reconnectCallCount: afterResumeDelay.reconnectCallCount,
          sessionsResumeCallCount: afterSuspendAndRelease.sessionsHandleSystemResumeCallCount,
          sessionsSuspendCallCount: afterSuspendAndRelease.sessionsHandleSystemSuspendCallCount,
          usageResumeCallCount: afterResumeDelay.usageHandleSystemResumeCallCount,
          usageSuspendCallCount: afterSuspendAndRelease.usageHandleSystemSuspendCallCount,
        }
      },
    })
  },

  async suspendDuringResumeDelayStepCallCounts(): Promise<{
    closeControlMastersCallCount: number
    reconnectCallCount: number
    sessionsResumeCallCount: number
    sessionsSuspendCallCount: number
    usageResumeCallCount: number
    usageSuspendCallCount: number
  }> {
    return await runPowerEventsScenario({
      run: async ({ emitPowerEvent, readStepCounts }) => {
        emitPowerEvent({ event: 'resume' })
        emitPowerEvent({ event: 'suspend' })
        await advanceScenarioMs({ ms: 60_000 })

        return {
          closeControlMastersCallCount: readStepCounts().closeControlMastersCallCount,
          reconnectCallCount: readStepCounts().reconnectCallCount,
          sessionsResumeCallCount: readStepCounts().sessionsHandleSystemResumeCallCount,
          sessionsSuspendCallCount: readStepCounts().sessionsHandleSystemSuspendCallCount,
          usageResumeCallCount: readStepCounts().usageHandleSystemResumeCallCount,
          usageSuspendCallCount: readStepCounts().usageHandleSystemSuspendCallCount,
        }
      },
    })
  },
}
