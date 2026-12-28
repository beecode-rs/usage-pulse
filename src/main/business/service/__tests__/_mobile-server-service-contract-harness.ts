import { vi } from 'vitest'
import { WebSocket } from 'ws'

vi.mock('electron', () => ({
  app: {
    getPath: (): string => '/tmp/usage-pulse-mobile-server-contract',
    getVersion: (): string => '0.6.1-test',
  },
}))

import { AppEventType } from '#src/main/business/enum/app-event-type-enum'
import { settingsRepoSingleton } from '#src/main/business/repo/settings-repo-singleton'
import { appEventBusSingleton } from '#src/main/business/service/app-event-bus-singleton'
import { _MobileServerService } from '#src/main/business/service/mobile-server-service-singleton'
import { sessionsPollServiceSingleton } from '#src/main/business/service/sessions/poll-service-singleton'
import { sessionsServiceSingleton } from '#src/main/business/service/sessions/service-singleton'
import { usagePollServiceSingleton } from '#src/main/business/service/usage-poll-service-singleton'
import { ProviderIdMapper } from '#src/shared/business/enum/provider-id-mapper-enum'
import { SessionProviderMapper } from '#src/shared/business/enum/session-provider-mapper-enum'
import { SessionStatusMapper } from '#src/shared/business/enum/session-status-mapper-enum'
import { UsageActivityStatus } from '#src/shared/business/enum/usage-activity-status-enum'
import { type MobileWsMessage } from '#src/shared/business/model/mobile-api-model'
import { type SessionInfo, type SessionSnapshot } from '#src/shared/business/model/session-model'
import { SettingsModel, type TrackerConfig } from '#src/shared/business/model/settings-model'
import { type TrackerTriggerResult } from '#src/shared/business/model/tracker-trigger-model'
import { type UsageSnapshot } from '#src/shared/business/model/usage-model'

const TEST_TOKEN = 'test-token'

const zaiTrackerFixture: TrackerConfig = {
  accessToken: '',
  id: 'tracker-main',
  isAutoRefreshPaused: false,
  name: 'z.ai',
  offHoursRefreshIntervalMs: 60_000,
  providerId: ProviderIdMapper.ZAI,
  triggerModel: 'glm-5.3-flash',
  triggerPrompt: 'what is your name, only name',
  workHoursEndMs: 64_800_000,
  workHoursRefreshIntervalMs: 60_000,
  workHoursStartMs: 36_000_000,
}

const triggerStateUsageSnapshotFixture: UsageSnapshot = {
  providers: [
    {
      isTriggering: true,
      providerId: ProviderIdMapper.CLAUDE,
      status: UsageActivityStatus.OK,
      trackerId: 'tracker-claude',
      trackerName: 'Claude',
      usage: [{ label: '5h window', usedPercent: 50 }],
    },
    {
      providerId: ProviderIdMapper.ZAI,
      status: UsageActivityStatus.OK,
      trackerId: 'tracker-zai',
      trackerName: 'z.ai',
      triggerErrorMessage: 'Trigger prompt failed (exit 127): command not found: claude',
      usage: [{ label: '5h window', usedPercent: 50 }],
    },
  ],
}

const sessionWaitingFixture: SessionInfo = {
  cwd: '/home/user/proj-a',
  kind: 'claude-code',
  name: 'session-a',
  pid: 1234,
  provider: SessionProviderMapper.CLAUDE_CODE,
  sessionId: 's-a',
  startedAt: 1_726_000_000_000,
  status: SessionStatusMapper.WAITING,
}

const storedBaselineSessionFixture: SessionInfo = {
  cwd: '/home/user/proj-a',
  kind: 'claude-code',
  name: 'session-a',
  pid: 1234,
  provider: SessionProviderMapper.CLAUDE_CODE,
  sessionId: 's-a',
  startedAt: 1_726_000_000_000,
  status: SessionStatusMapper.BUSY,
}

const storedBaselineSnapshotFixture: SessionSnapshot = {
  fetchedAt: 1_726_000_000_000,
  sessions: [storedBaselineSessionFixture],
  unreachableHosts: [],
}

const changedSessionsSnapshotFixture: SessionSnapshot = {
  fetchedAt: 1_726_000_002_000,
  sessions: [{ ...storedBaselineSessionFixture, status: SessionStatusMapper.IDLE }],
  unreachableHosts: [],
}

const usageSnapshotFixture: UsageSnapshot = {
  providers: [
    {
      fetchedAt: 1_726_000_000_000,
      providerId: ProviderIdMapper.CLAUDE,
      status: UsageActivityStatus.OK,
      trackerId: 'tracker-main',
      trackerName: 'Claude',
      usage: [{ label: '5h window', usedPercent: 50 }],
    },
  ],
}

const withStartedService = async <RESULT>(params: {
  run: (params: { service: _MobileServerService }) => Promise<RESULT>
  trackers?: TrackerConfig[]
}): Promise<RESULT> => {
  const { run, trackers = [] } = params
  const settings = new SettingsModel({
    settings: {
      ...new SettingsModel(),
      isMobileServerEnabled: true,
      mobileServerPort: 0,
      mobileServerToken: TEST_TOKEN,
      trackers,
    },
  })
  const fetchSpy = vi.spyOn(settingsRepoSingleton(), 'fetch').mockReturnValue(settings)
  const service = new _MobileServerService()
  await service.start()

  try {
    return await run({ service })
  } finally {
    await service.stop()
    fetchSpy.mockRestore()
  }
}

const resolveFetchInit = (params: { body?: unknown; headers: Record<string, string>; method: string }): RequestInit => {
  const { body, headers, method } = params

  if (body === undefined) {
    return { headers, method }
  }

  const jsonHeaders: Record<string, string> = { ...headers }
  jsonHeaders['content-type'] = 'application/json'

  return { body: JSON.stringify(body), headers: jsonHeaders, method }
}

const fetchApiResponse = async (params: {
  body?: unknown
  method?: string
  path: string
  port: number
  tokenVia: string
}): Promise<{ body: unknown; status: number }> => {
  const { body, method = 'GET', path, port, tokenVia } = params
  const headers: Record<string, string> = {}
  let url = `http://127.0.0.1:${String(port)}${path}`

  if (tokenVia === 'bearer') {
    headers.authorization = `Bearer ${TEST_TOKEN}`
  }

  if (tokenVia === 'query') {
    url = `${url}?token=${TEST_TOKEN}`
  }

  const response = await fetch(url, resolveFetchInit({ body, headers, method }))

  return { body: await response.json(), status: response.status }
}

const collectWsMessages = (params: {
  count: number
  onOpen: () => void
  port: number
  token: string
  type?: MobileWsMessage['type']
}): Promise<MobileWsMessage[]> => {
  const { count, onOpen, port, token, type } = params

  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${String(port)}/ws?token=${token}`)
    const messages: MobileWsMessage[] = []
    const timeoutId = setTimeout(() => {
      cleanup()
      reject(new Error('timed out waiting for websocket messages'))
    }, 2_000)
    const cleanup = (): void => {
      clearTimeout(timeoutId)
      ws.removeAllListeners()
      ws.close()
    }

    ws.on('error', () => {
      return undefined
    })
    ws.on('message', (data) => {
      const message = JSON.parse((data as Buffer).toString()) as MobileWsMessage

      if (type !== undefined && message.type !== type) {
        return
      }

      messages.push(message)

      if (messages.length >= count) {
        cleanup()
        resolve(messages)
      }
    })
    ws.on('close', () => {
      cleanup()
      resolve(messages)
    })
    ws.on('open', () => {
      onOpen()
    })
  })
}

const waitForConnectedDeviceCount = (params: { count: number; service: _MobileServerService }): Promise<number> => {
  return new Promise((resolve) => {
    const intervalId = setInterval(() => {
      if (params.service.getConnectedDevices().length !== params.count) {
        return
      }

      cleanup()
      resolve(params.count)
    }, 20)
    const timeoutId = setTimeout(() => {
      cleanup()
      resolve(params.service.getConnectedDevices().length)
    }, 2_000)
    const cleanup = (): void => {
      clearInterval(intervalId)
      clearTimeout(timeoutId)
    }
  })
}

export const mobileServerServiceContractHarness = {
  async connectedDevicesAfterConnect(params: { token: string }): Promise<unknown[]> {
    const { token } = params

    return await withStartedService({
      run: async ({ service }) => {
        await collectWsMessages({
          count: 1,
          onOpen: () => undefined,
          port: service.getPort() ?? 0,
          token,
        })

        return service.getConnectedDevices().map((device) => {
          return {
            hasAddress: device.address !== '',
            hasConnectedAt: device.connectedAt > 0,
            hasId: device.id !== '',
            hasUserAgent: device.userAgent !== '',
          }
        })
      },
    })
  },

  async connectedDevicesAfterDisconnect(params: { token: string }): Promise<number> {
    const { token } = params

    return await withStartedService({
      run: async ({ service }) => {
        await collectWsMessages({
          count: 1,
          onOpen: () => undefined,
          port: service.getPort() ?? 0,
          token,
        })

        return await waitForConnectedDeviceCount({ count: 0, service })
      },
    })
  },

  async devicesChangedEventCounts(params: { token: string }): Promise<number[]> {
    const { token } = params

    return await withStartedService({
      run: async ({ service }) => {
        const capturedDeviceCounts: number[] = []
        const subscription = appEventBusSingleton().subscribe({
          listener: (devices) => {
            capturedDeviceCounts.push(devices.length)
          },
          type: AppEventType.MOBILE_DEVICES_CHANGED,
        })

        try {
          await collectWsMessages({
            count: 1,
            onOpen: () => undefined,
            port: service.getPort() ?? 0,
            token,
          })
          await waitForConnectedDeviceCount({ count: 0, service })

          return capturedDeviceCounts
        } finally {
          subscription.unsubscribe()
        }
      },
    })
  },

  async firstWsMessage(params: { token: string }): Promise<unknown> {
    const { token } = params

    return await withStartedService({
      run: async ({ service }) => {
        const messages = await collectWsMessages({
          count: 1,
          onOpen: () => undefined,
          port: service.getPort() ?? 0,
          token,
        })

        return messages[0]
      },
    })
  },

  async healthResponse(params: { tokenVia: string }): Promise<{ body: unknown; status: number }> {
    const { tokenVia } = params

    return await withStartedService({
      run: async ({ service }) => {
        return await fetchApiResponse({ path: '/api/health', port: service.getPort() ?? 0, tokenVia })
      },
    })
  },

  async sessionFinishedFromStoredBaselineMessage(params: { token: string }): Promise<unknown> {
    const { token } = params
    // The spy stands in for the poll service's stored snapshot: the derived
    // events service is constructed by the server with its default param, so
    // the baseline must be read through sessionsPollServiceSingleton()
    // .getSnapshot() for this term to pass.
    const getSnapshotSpy = vi
      .spyOn(sessionsPollServiceSingleton(), 'getSnapshot')
      .mockReturnValue(storedBaselineSnapshotFixture)

    try {
      return await withStartedService({
        run: async ({ service }) => {
          const messages = await collectWsMessages({
            count: 1,
            onOpen: () => {
              appEventBusSingleton().emit({
                payload: changedSessionsSnapshotFixture,
                type: AppEventType.SESSIONS_SNAPSHOT,
              })
            },
            port: service.getPort() ?? 0,
            token,
            type: 'session-finished',
          })

          return messages[0]
        },
      })
    } finally {
      getSnapshotSpy.mockRestore()
    }
  },

  async sessionInterruptResponse(params: {
    body: unknown
    interruptErrorMessage?: string
    tokenVia: string
  }): Promise<{ body: unknown; interruptCalls: { hostId?: string; sessionId: string }[]; status: number }> {
    const { body, interruptErrorMessage, tokenVia } = params

    return await withStartedService({
      run: async ({ service }) => {
        const interruptCalls: { hostId?: string; sessionId: string }[] = []
        const interruptSpy = vi
          .spyOn(sessionsServiceSingleton(), 'interruptSession')
          .mockImplementation((callParams: { hostId?: string; sessionId: string }) => {
            const { hostId, sessionId } = callParams

            if (hostId === undefined) {
              interruptCalls.push({ sessionId })
            } else {
              interruptCalls.push({ hostId, sessionId })
            }

            if (interruptErrorMessage === undefined) {
              return Promise.resolve()
            }

            return Promise.reject(new Error(interruptErrorMessage))
          })

        try {
          const response = await fetchApiResponse({
            body,
            method: 'POST',
            path: '/api/session/interrupt',
            port: service.getPort() ?? 0,
            tokenVia,
          })

          return { body: response.body, interruptCalls, status: response.status }
        } finally {
          interruptSpy.mockRestore()
        }
      },
    })
  },

  async sessionRefreshResponse(params: {
    body: unknown
    tokenVia: string
  }): Promise<{ body: unknown; refreshParams: { isRemoteCacheSkipped?: boolean }[]; status: number }> {
    const { body, tokenVia } = params

    return await withStartedService({
      run: async ({ service }) => {
        const refreshParams: { isRemoteCacheSkipped?: boolean }[] = []
        const refreshSpy = vi
          .spyOn(sessionsPollServiceSingleton(), 'refreshNow')
          .mockImplementation((callParams: { isRemoteCacheSkipped?: boolean } | undefined) => {
            refreshParams.push({ isRemoteCacheSkipped: callParams?.isRemoteCacheSkipped })

            return Promise.resolve({ fetchedAt: 0, sessions: [], unreachableHosts: [] })
          })

        try {
          const response = await fetchApiResponse({
            body,
            method: 'POST',
            path: '/api/session/refresh',
            port: service.getPort() ?? 0,
            tokenVia,
          })

          return { body: response.body, refreshParams, status: response.status }
        } finally {
          refreshSpy.mockRestore()
        }
      },
    })
  },

  async sessionWaitingMessage(params: { token: string }): Promise<unknown> {
    const { token } = params

    return await withStartedService({
      run: async ({ service }) => {
        const messages = await collectWsMessages({
          count: 1,
          onOpen: () => {
            appEventBusSingleton().emit({ payload: sessionWaitingFixture, type: AppEventType.SESSION_WAITING })
          },
          port: service.getPort() ?? 0,
          token,
          type: 'session-waiting',
        })

        return messages[0]
      },
    })
  },

  async settingsSavedMessage(params: { dashboardIdleGroupAfterMs: number; token: string }): Promise<unknown> {
    const { dashboardIdleGroupAfterMs, token } = params

    return await withStartedService({
      run: async ({ service }) => {
        const messages = await collectWsMessages({
          count: 2,
          onOpen: () => {
            const settings = new SettingsModel({
              settings: { ...settingsRepoSingleton().fetch(), dashboardIdleGroupAfterMs },
            })
            vi.spyOn(settingsRepoSingleton(), 'fetch').mockReturnValue(settings)
            appEventBusSingleton().emit({ payload: settings, type: AppEventType.SETTINGS_SAVED })
          },
          port: service.getPort() ?? 0,
          token,
          type: 'state',
        })

        return messages[1]
      },
    })
  },

  async stateResponse(params: { tokenVia: string }): Promise<{ body: unknown; status: number }> {
    const { tokenVia } = params

    return await withStartedService({
      run: async ({ service }) => {
        return await fetchApiResponse({ path: '/api/state', port: service.getPort() ?? 0, tokenVia })
      },
    })
  },

  async stateResponseIdleGroup(params: { tokenVia: string }): Promise<unknown> {
    const { body } = await mobileServerServiceContractHarness.stateResponse(params)

    return body
  },

  async trackerRefreshResponse(params: {
    body: unknown
    tokenVia: string
  }): Promise<{ body: unknown; refreshedTrackerIds: string[]; status: number }> {
    const { body, tokenVia } = params

    return await withStartedService({
      run: async ({ service }) => {
        const refreshedTrackerIds: string[] = []
        const refreshTrackerSpy = vi
          .spyOn(usagePollServiceSingleton(), 'refreshTracker')
          .mockImplementation((callParams: { trackerId: string }) => {
            refreshedTrackerIds.push(callParams.trackerId)

            return Promise.resolve()
          })

        try {
          const response = await fetchApiResponse({
            body,
            method: 'POST',
            path: '/api/tracker/refresh',
            port: service.getPort() ?? 0,
            tokenVia,
          })

          return { body: response.body, refreshedTrackerIds, status: response.status }
        } finally {
          refreshTrackerSpy.mockRestore()
        }
      },
    })
  },

  async trackerSetPausedResponse(params: {
    body: unknown
    tokenVia: string
  }): Promise<{ body: unknown; savedPausedFlags: boolean[]; status: number }> {
    const { body, tokenVia } = params

    return await withStartedService({
      run: async ({ service }) => {
        const savedPausedFlags: boolean[] = []
        const saveSpy = vi
          .spyOn(settingsRepoSingleton(), 'save')
          .mockImplementation((callParams: { settings: SettingsModel }) => {
            savedPausedFlags.push(
              ...callParams.settings.trackers.map((tracker) => {
                return tracker.isAutoRefreshPaused
              }),
            )

            return Promise.resolve()
          })

        try {
          const response = await fetchApiResponse({
            body,
            method: 'POST',
            path: '/api/tracker/set-paused',
            port: service.getPort() ?? 0,
            tokenVia,
          })

          return { body: response.body, savedPausedFlags, status: response.status }
        } finally {
          saveSpy.mockRestore()
        }
      },
      trackers: [zaiTrackerFixture],
    })
  },

  async trackerTriggerResponse(params: {
    body: unknown
    tokenVia: string
  }): Promise<{ body: unknown; status: number; triggeredTrackerIds: string[] }> {
    const { body, tokenVia } = params

    return await withStartedService({
      run: async ({ service }) => {
        const triggeredTrackerIds: string[] = []
        const triggerTrackerSpy = vi
          .spyOn(usagePollServiceSingleton(), 'triggerTracker')
          .mockImplementation((callParams: { trackerId: string }) => {
            triggeredTrackerIds.push(callParams.trackerId)

            return new Promise<TrackerTriggerResult | undefined>(() => {
              return undefined
            })
          })

        try {
          const response = await fetchApiResponse({
            body,
            method: 'POST',
            path: '/api/tracker/trigger',
            port: service.getPort() ?? 0,
            tokenVia,
          })

          return { body: response.body, status: response.status, triggeredTrackerIds }
        } finally {
          triggerTrackerSpy.mockRestore()
        }
      },
      trackers: [zaiTrackerFixture],
    })
  },

  async triggerStateSnapshotMessage(params: { token: string }): Promise<unknown> {
    const { token } = params

    return await withStartedService({
      run: async ({ service }) => {
        const messages = await collectWsMessages({
          count: 1,
          onOpen: () => {
            appEventBusSingleton().emit({
              payload: triggerStateUsageSnapshotFixture,
              type: AppEventType.USAGE_SNAPSHOT,
            })
          },
          port: service.getPort() ?? 0,
          token,
          type: 'usage-snapshot',
        })

        return messages[0]
      },
    })
  },

  async unknownRouteResponse(params: { tokenVia: string }): Promise<{ body: unknown; status: number }> {
    const { tokenVia } = params

    return await withStartedService({
      run: async ({ service }) => {
        return await fetchApiResponse({ path: '/api/unknown', port: service.getPort() ?? 0, tokenVia })
      },
    })
  },

  async usageSnapshotMessage(params: { token: string }): Promise<unknown> {
    const { token } = params

    return await withStartedService({
      run: async ({ service }) => {
        const messages = await collectWsMessages({
          count: 1,
          onOpen: () => {
            appEventBusSingleton().emit({ payload: usageSnapshotFixture, type: AppEventType.USAGE_SNAPSHOT })
          },
          port: service.getPort() ?? 0,
          token,
          type: 'usage-snapshot',
        })

        return messages[0]
      },
    })
  },

  async wrongTokenUpgradeClosed(params: { token: string }): Promise<boolean> {
    const { token } = params

    return await withStartedService({
      run: async ({ service }) => {
        const messages = await collectWsMessages({
          count: 1,
          onOpen: () => undefined,
          port: service.getPort() ?? 0,
          token,
        })

        return messages.length === 0
      },
    })
  },
}
