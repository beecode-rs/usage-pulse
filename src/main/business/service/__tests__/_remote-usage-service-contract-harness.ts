// Contract for the remote usage service reconnect step.
// The contractor resolves flat callable subjects, so the terms drive the
// scenario functions in __tests__/_remote-usage-service-contract-harness.ts.
// The harness mocks the remote server ws client module with a recording fake
// (every constructed client counts its connect calls), spies the settings repo
// fetch with two configured remote servers, and drives one service instance
// through start() (which connects once per server at creation) and reconnect().

import { vi } from 'vitest'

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
import { _RemoteUsageService } from '#src/main/business/service/remote-usage-service-singleton'
import { SettingsModel } from '#src/shared/business/model/settings-model'

export const remoteUsageServiceContractHarness = {
  reconnectConnectCallsPerServer(): { connectCallsByServer: number[]; createdConnectionCount: number } {
    const settings = new SettingsModel({
      settings: {
        ...new SettingsModel(),
        remoteServers: [
          { host: '192.0.2.10', id: 'server-a', name: 'Server A', port: 8601, token: 'token-a' },
          { host: '192.0.2.11', id: 'server-b', name: 'Server B', port: 8602, token: 'token-b' },
        ],
      },
    })
    const fetchSpy = vi.spyOn(settingsRepoSingleton(), 'fetch').mockReturnValue(settings)
    const service = new _RemoteUsageService()

    try {
      service.start()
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
    } finally {
      service.stop()
      fetchSpy.mockRestore()
      remoteClientMock.reset()
    }
  },
}
