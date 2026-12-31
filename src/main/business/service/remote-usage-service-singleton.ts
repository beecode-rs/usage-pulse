import { singletonPattern } from '@beecode/msh-util'

import { AppEventType } from '#src/main/business/enum/app-event-type-enum'
import { settingsRepoSingleton } from '#src/main/business/repo/settings-repo-singleton'
import { appEventBusSingleton } from '#src/main/business/service/app-event-bus-singleton'
import { remoteServerApiService } from '#src/main/business/service/remote-server-api-service'
import { RemoteServerWsClientService } from '#src/main/business/service/remote-server-ws-client-service'
import { constant } from '#src/main/util/constant'
import { RemoteServerConnectionStatus } from '#src/shared/business/enum/remote-server-connection-status-enum'
import { type UsageWindowKindMapper } from '#src/shared/business/enum/usage-window-kind-mapper-enum'
import { type RemoteServerConfig } from '#src/shared/business/model/settings-model'
import { type UsageHistoryGroupDetailModel } from '#src/shared/business/model/usage-history-model'
import {
  type ProviderSnapshot,
  type RemoteServerStatus,
  type UsageSnapshot,
} from '#src/shared/business/model/usage-model'
import { errorUtil } from '#src/shared/util/error-util'

type RemoteServerConnection = {
  client: RemoteServerWsClientService
  config: RemoteServerConfig
  errorMessage?: string
  providers: ProviderSnapshot[]
  status: RemoteServerConnectionStatus
}

type RemoteTrackerRef = {
  connection: RemoteServerConnection
  remoteTrackerId: string
}

export class _RemoteUsageService {
  protected _actionErrorMessageByTrackerId = new Map<string, string>()
  protected _connectionByServerId = new Map<string, RemoteServerConnection>()
  protected _remoteServers: RemoteServerConfig[] = []
  protected _settingsSavedSubscription: { unsubscribe: () => void } | undefined
  protected readonly _settingsRepo = settingsRepoSingleton()

  start(): void {
    this.stop()
    this._settingsSavedSubscription = appEventBusSingleton().subscribe({
      listener: (settings) => {
        this._syncConnections({ remoteServers: settings.remoteServers })
      },
      type: AppEventType.SETTINGS_SAVED,
    })
    this._syncConnections({ remoteServers: this._settingsRepo.fetch().remoteServers })
  }

  stop(): void {
    this._settingsSavedSubscription?.unsubscribe()
    this._settingsSavedSubscription = undefined
    this._connectionByServerId.forEach((connection) => {
      connection.client.disconnect()
    })
    this._connectionByServerId.clear()
    this._actionErrorMessageByTrackerId.clear()
    this._remoteServers = []
  }

  reconnect(): void {
    this._connectionByServerId.forEach((connection) => {
      connection.client.connect()
    })
  }

  getSnapshot(): UsageSnapshot {
    return { providers: this._buildProviderSnapshots(), remoteServers: this._buildServerStatuses() }
  }

  // Reads a history group straight from the remote desktop (the local repo never records remote
  // trackers). A remote prefix without a configured server answers the empty group an unknown
  // local tracker gets; a failing request rejects so the caller can surface it.
  async getHistory(params: {
    groupIndex: number
    trackerId: string
    windowKind: UsageWindowKindMapper
  }): Promise<UsageHistoryGroupDetailModel> {
    const { groupIndex, trackerId, windowKind } = params
    const trackerRef = this._resolveTrackerRef({ trackerId })

    if (trackerRef === undefined) {
      return { groupCount: 0, groupIndex, samples: [] }
    }

    return await remoteServerApiService.getHistory({
      endpoint: trackerRef.connection.config,
      groupIndex,
      trackerId: trackerRef.remoteTrackerId,
      windowKind,
    })
  }

  isRemoteTrackerId(params: { trackerId: string }): boolean {
    const { trackerId } = params

    return trackerId.startsWith(constant.remoteServer.trackerIdPrefix)
  }

  async refreshAll(): Promise<void> {
    await Promise.all(
      this._buildProviderSnapshots()
        .filter((provider) => {
          return provider.isAutoRefreshPaused !== true
        })
        .map((provider) => {
          return this.refreshTracker({ trackerId: provider.trackerId })
        }),
    )
  }

  async refreshTracker(params: { trackerId: string }): Promise<void> {
    const { trackerId } = params

    await this._runTrackerAction({
      action: async ({ connection, remoteTrackerId }) => {
        return await remoteServerApiService.refreshTracker({
          endpoint: connection.config,
          trackerId: remoteTrackerId,
        })
      },
      trackerId,
    })
  }

  async setTrackerPaused(params: { isAutoRefreshPaused: boolean; trackerId: string }): Promise<void> {
    const { isAutoRefreshPaused, trackerId } = params

    await this._runTrackerAction({
      action: async ({ connection, remoteTrackerId }) => {
        return await remoteServerApiService.setTrackerPaused({
          endpoint: connection.config,
          isAutoRefreshPaused,
          trackerId: remoteTrackerId,
        })
      },
      trackerId,
    })
  }

  async triggerTracker(params: { trackerId: string }): Promise<void> {
    const { trackerId } = params

    await this._runTrackerAction({
      action: async ({ connection, remoteTrackerId }) => {
        return await remoteServerApiService.triggerTracker({
          endpoint: connection.config,
          trackerId: remoteTrackerId,
        })
      },
      trackerId,
    })
  }

  async testConnection(params: { host: string; port: number; token: string }): Promise<string> {
    return await remoteServerApiService.checkHealth({ endpoint: params })
  }

  protected async _runTrackerAction(params: {
    action: (trackerRef: RemoteTrackerRef) => Promise<ProviderSnapshot[]>
    trackerId: string
  }): Promise<void> {
    const { action, trackerId } = params
    const trackerRef = this._resolveTrackerRef({ trackerId })

    if (trackerRef === undefined) {
      return
    }

    this._actionErrorMessageByTrackerId.delete(trackerId)

    try {
      const providers = await action(trackerRef)
      this._storeProviders({ providers, serverId: trackerRef.connection.config.id })
    } catch (error) {
      this._actionErrorMessageByTrackerId.set(trackerId, errorUtil.resolveMessage(error))
      this._emitSnapshot()
    }
  }

  protected _resolveTrackerRef(params: { trackerId: string }): RemoteTrackerRef | undefined {
    const { trackerId } = params
    const connection = [...this._connectionByServerId.values()].find((candidate) => {
      return trackerId.startsWith(this._resolveTrackerIdPrefix({ serverId: candidate.config.id }))
    })

    if (connection === undefined) {
      return undefined
    }

    return {
      connection,
      remoteTrackerId: trackerId.slice(this._resolveTrackerIdPrefix({ serverId: connection.config.id }).length),
    }
  }

  protected _resolveTrackerIdPrefix(params: { serverId: string }): string {
    const { serverId } = params

    return `${constant.remoteServer.trackerIdPrefix}${serverId}${constant.remoteServer.trackerIdSeparator}`
  }

  protected _syncConnections(params: { remoteServers: RemoteServerConfig[] }): void {
    const { remoteServers } = params
    const nextServerIds = new Set(
      remoteServers.map((server) => {
        return server.id
      }),
    )

    this._connectionByServerId.forEach((connection, serverId) => {
      if (!nextServerIds.has(serverId)) {
        this._removeConnection({ serverId: connection.config.id })
      }
    })
    remoteServers.forEach((server) => {
      this._upsertConnection({ server })
    })
    this._remoteServers = remoteServers
    this._emitSnapshot()
  }

  protected _upsertConnection(params: { server: RemoteServerConfig }): void {
    const { server } = params
    const existingConnection = this._connectionByServerId.get(server.id)

    if (existingConnection !== undefined && this._isSameEndpoint({ left: existingConnection.config, right: server })) {
      existingConnection.config = server

      return
    }

    if (existingConnection !== undefined) {
      this._removeConnection({ serverId: server.id })
    }

    this._connectionByServerId.set(server.id, this._createConnection({ server }))
  }

  protected _createConnection(params: { server: RemoteServerConfig }): RemoteServerConnection {
    const { server } = params
    const client = new RemoteServerWsClientService({
      listeners: {
        onProviders: (providers) => {
          this._storeProviders({ providers, serverId: server.id })
        },
        onStatus: ({ errorMessage, status }) => {
          this._storeStatus({ errorMessage, serverId: server.id, status })
        },
      },
      url: remoteServerApiService.resolveWsUrl({ endpoint: server }),
    })
    const connection: RemoteServerConnection = {
      client,
      config: server,
      providers: [],
      status: RemoteServerConnectionStatus.CONNECTING,
    }

    client.connect()

    return connection
  }

  protected _removeConnection(params: { serverId: string }): void {
    const { serverId } = params
    const connection = this._connectionByServerId.get(serverId)

    if (connection === undefined) {
      return
    }

    connection.client.disconnect()
    this._connectionByServerId.delete(serverId)
    const trackerIdPrefix = this._resolveTrackerIdPrefix({ serverId })
    Array.from(this._actionErrorMessageByTrackerId.keys()).forEach((trackerId) => {
      if (trackerId.startsWith(trackerIdPrefix)) {
        this._actionErrorMessageByTrackerId.delete(trackerId)
      }
    })
  }

  protected _isSameEndpoint(params: { left: RemoteServerConfig; right: RemoteServerConfig }): boolean {
    const { left, right } = params

    return left.host === right.host && left.port === right.port && left.token === right.token
  }

  protected _storeProviders(params: { providers: ProviderSnapshot[]; serverId: string }): void {
    const { providers, serverId } = params
    const connection = this._connectionByServerId.get(serverId)

    if (connection === undefined) {
      return
    }

    connection.providers = providers
    this._emitSnapshot()
  }

  protected _storeStatus(params: {
    errorMessage?: string
    serverId: string
    status: RemoteServerConnectionStatus
  }): void {
    const { errorMessage, serverId, status } = params
    const connection = this._connectionByServerId.get(serverId)

    if (connection === undefined) {
      return
    }

    connection.status = status
    connection.errorMessage = errorMessage
    this._emitSnapshot()
  }

  protected _emitSnapshot(): void {
    appEventBusSingleton().emit({ payload: this.getSnapshot(), type: AppEventType.REMOTE_USAGE_SNAPSHOT })
  }

  protected _buildProviderSnapshots(): ProviderSnapshot[] {
    return this._remoteServers.flatMap((server) => {
      const connection = this._connectionByServerId.get(server.id)

      if (connection === undefined) {
        return []
      }

      return connection.providers.map((provider) => {
        return this._toRemoteProviderSnapshot({ provider, server })
      })
    })
  }

  protected _toRemoteProviderSnapshot(params: {
    provider: ProviderSnapshot
    server: RemoteServerConfig
  }): ProviderSnapshot {
    const { provider, server } = params
    const trackerId = `${this._resolveTrackerIdPrefix({ serverId: server.id })}${provider.trackerId}`

    return {
      ...provider,
      remoteServerId: server.id,
      remoteServerName: server.name,
      trackerId,
      trackerName: `${provider.trackerName} (${server.name})`,
      triggerErrorMessage: this._actionErrorMessageByTrackerId.get(trackerId) ?? provider.triggerErrorMessage,
    }
  }

  protected _buildServerStatuses(): RemoteServerStatus[] {
    return this._remoteServers.map((server) => {
      const connection = this._connectionByServerId.get(server.id)

      return {
        errorMessage: connection?.errorMessage,
        id: server.id,
        name: server.name,
        providersCount: connection?.providers.length ?? 0,
        status: connection?.status ?? RemoteServerConnectionStatus.CONNECTING,
      }
    })
  }
}

export const remoteUsageServiceSingleton = singletonPattern(() => {
  return new _RemoteUsageService()
})
