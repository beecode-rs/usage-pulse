// Contract for the remote usage service reconnect step and history lookup.
// The contractor resolves flat callable subjects, so the terms drive the
// scenario functions in __tests__/_remote-usage-service-contract-harness.ts.
// The harness mocks the remote server ws client module with a recording fake
// (every constructed client counts its connect calls), spies the settings repo
// fetch with two configured remote servers, and drives one service instance
// through start() (which connects once per server at creation). The history
// scenarios additionally spy the remote server api service, so no remote
// desktop is needed. Each scenario answers a flat summary, because the
// contractor compares top-level scalars and scalar arrays only.

import { type MockInstance, vi } from 'vitest'

const remoteClientMock = vi.hoisted(() => {
  const instances: { connectCallsCount: number }[] = []

  return {
    instances,
    reset: (): void => {
      instances.length = 0
    },
  }
})

vi.mock('#src/main/business/service/remote-server-ws-client-service', () => {
  return {
    // eslint-disable-next-line @typescript-eslint/naming-convention -- the mocked module exports the class under its PascalCase name
    RemoteServerWsClientService: class RemoteServerWsClientService {
      connectCallsCount = 0

      constructor(_params: unknown) {
        remoteClientMock.instances.push(this)
      }

      connect(): void {
        this.connectCallsCount += 1
      }

      disconnect(): void {
        return undefined
      }
    },
  }
})

import { settingsRepoSingleton } from '#src/main/business/repo/settings-repo-singleton'
import { remoteServerApiService } from '#src/main/business/service/remote-server-api-service'
import { _RemoteUsageService } from '#src/main/business/service/remote-usage-service-singleton'
import { UsageWindowKindMapper } from '#src/shared/business/enum/usage-window-kind-mapper-enum'
import { type RemoteServerConfig, SettingsModel } from '#src/shared/business/model/settings-model'
import { type UsageHistoryGroupDetailModel } from '#src/shared/business/model/usage-history-model'
import { errorUtil } from '#src/shared/util/error-util'

const serverAFixture: RemoteServerConfig = {
  host: '192.0.2.10',
  id: 'server-a',
  name: 'Server A',
  port: 8601,
  token: 'token-a',
}
const serverBFixture: RemoteServerConfig = {
  host: '192.0.2.11',
  id: 'server-b',
  name: 'Server B',
  port: 8602,
  token: 'token-b',
}

const historyFixture: UsageHistoryGroupDetailModel = {
  group: { windowEndAt: 1_700_000_900_000, windowStartAt: 1_700_000_000_000 },
  groupCount: 3,
  groupIndex: 1,
  samples: [
    {
      fetchedAt: 1_700_000_100_000,
      usedPercent: 10,
      windowEndAt: 1_700_000_900_000,
      windowKind: UsageWindowKindMapper.FIVE_HOUR_WINDOW,
      windowStartAt: 1_700_000_000_000,
    },
    {
      fetchedAt: 1_700_000_200_000,
      usedPercent: 20,
      windowEndAt: 1_700_000_900_000,
      windowKind: UsageWindowKindMapper.FIVE_HOUR_WINDOW,
      windowStartAt: 1_700_000_000_000,
    },
  ],
}

type HistoryParams = { groupIndex: number; trackerId: string; windowKind: UsageWindowKindMapper }

// One call the service made to the remote server api service, flattened for the contract summary.
type HistoryApiCall = {
  host: string
  port: number
  token: string
  trackerId: string
  windowKind: UsageWindowKindMapper
}

const withStartedService = async <RESULT>(params: {
  run: (params: { service: _RemoteUsageService }) => RESULT | Promise<RESULT>
}): Promise<RESULT> => {
  const settings = new SettingsModel({
    settings: {
      ...new SettingsModel(),
      remoteServers: [serverAFixture, serverBFixture],
    },
  })
  const fetchSpy = vi.spyOn(settingsRepoSingleton(), 'fetch').mockReturnValue(settings)
  const service = new _RemoteUsageService()

  try {
    service.start()

    return await params.run({ service })
  } finally {
    service.stop()
    fetchSpy.mockRestore()
    remoteClientMock.reset()
  }
}

// Records every history call with the endpoint it targeted and the id it carried, answering the
// fixture or rejecting with the message.
const spyOnHistoryApi = (params: {
  calls: HistoryApiCall[]
  errorMessage?: string
}): MockInstance<typeof remoteServerApiService.getHistory> => {
  const { calls, errorMessage } = params

  return vi.spyOn(remoteServerApiService, 'getHistory').mockImplementation((callParams) => {
    const { endpoint, trackerId, windowKind } = callParams

    calls.push({ host: endpoint.host, port: endpoint.port, token: endpoint.token, trackerId, windowKind })

    if (errorMessage !== undefined) {
      return Promise.reject(new Error(errorMessage))
    }

    return Promise.resolve(historyFixture)
  })
}

export const remoteUsageServiceContractHarness = {
  async getHistoryFailure(
    params: HistoryParams,
  ): Promise<{ apiCallsCount: number; errorMessage: string; rejected: boolean }> {
    const calls: HistoryApiCall[] = []
    const getHistorySpy = spyOnHistoryApi({ calls, errorMessage: 'the remote desktop did not answer in time' })

    try {
      return await withStartedService({
        run: async ({ service }) => {
          try {
            await service.getHistory(params)

            return { apiCallsCount: calls.length, errorMessage: '', rejected: false }
          } catch (error) {
            return { apiCallsCount: calls.length, errorMessage: errorUtil.resolveMessage(error), rejected: true }
          }
        },
      })
    } finally {
      getHistorySpy.mockRestore()
    }
  },

  async getHistoryResolvedTracker(params: HistoryParams): Promise<{
    endpointHost: string
    endpointPort: number
    endpointToken: string
    groupCount: number
    groupIndex: number
    groupWindowEndAt: number | undefined
    groupWindowStartAt: number | undefined
    samplesCount: number
    trackerId: string
    windowKind: string
  }> {
    const calls: HistoryApiCall[] = []
    const getHistorySpy = spyOnHistoryApi({ calls })

    try {
      return await withStartedService({
        run: async ({ service }) => {
          const history = await service.getHistory(params)
          const [call] = calls

          if (call === undefined) {
            throw new Error('the remote server api service was not called')
          }

          return {
            endpointHost: call.host,
            endpointPort: call.port,
            endpointToken: call.token,
            groupCount: history.groupCount,
            groupIndex: history.groupIndex,
            groupWindowEndAt: history.group?.windowEndAt,
            groupWindowStartAt: history.group?.windowStartAt,
            samplesCount: history.samples.length,
            trackerId: call.trackerId,
            windowKind: call.windowKind,
          }
        },
      })
    } finally {
      getHistorySpy.mockRestore()
    }
  },

  async getHistoryUnresolvedTracker(params: HistoryParams): Promise<{
    apiCallsCount: number
    groupCount: number
    groupIndex: number
    hasGroup: boolean
    samplesCount: number
  }> {
    const calls: HistoryApiCall[] = []
    const getHistorySpy = spyOnHistoryApi({ calls })

    try {
      return await withStartedService({
        run: async ({ service }) => {
          const history = await service.getHistory(params)

          return {
            apiCallsCount: calls.length,
            groupCount: history.groupCount,
            groupIndex: history.groupIndex,
            hasGroup: history.group !== undefined,
            samplesCount: history.samples.length,
          }
        },
      })
    } finally {
      getHistorySpy.mockRestore()
    }
  },

  async reconnectConnectCallsPerServer(): Promise<{ connectCallsByServer: number[]; createdConnectionCount: number }> {
    return await withStartedService({
      run: ({ service }) => {
        remoteClientMock.instances.forEach((instance) => {
          instance.connectCallsCount = 0
        })

        service.reconnect()

        return {
          connectCallsByServer: remoteClientMock.instances.map((instance) => {
            return instance.connectCallsCount
          }),
          createdConnectionCount: remoteClientMock.instances.length,
        }
      },
    })
  },
}
