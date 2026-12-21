import { type RawData, WebSocket } from 'ws'

import { remoteServerUsageMessageSchema } from '#src/main/business/schema/remote-server-api-schema'
import { constant } from '#src/main/util/constant'
import { validationUtil } from '#src/main/util/validation-util'
import { RemoteServerConnectionStatus } from '#src/shared/business/enum/remote-server-connection-status-enum'
import { type ProviderSnapshot } from '#src/shared/business/model/usage-model'
import { errorUtil } from '#src/shared/util/error-util'

export type RemoteServerWsClientListeners = {
  onProviders: (providers: ProviderSnapshot[]) => void
  onStatus: (params: { errorMessage?: string; status: RemoteServerConnectionStatus }) => void
}

export class RemoteServerWsClientService {
  protected _isStopped = true
  protected _lastErrorMessage: string | undefined
  protected _reconnectAttemptCount = 0
  protected _reconnectTimeout: ReturnType<typeof setTimeout> | undefined
  protected _socket: WebSocket | undefined
  protected _watchdogTimeout: ReturnType<typeof setTimeout> | undefined

  constructor(
    protected readonly _params: {
      listeners: RemoteServerWsClientListeners
      url: string
    },
  ) {}

  connect(): void {
    this._isStopped = false
    this._clearReconnectTimeout()
    this._closeSocket()
    this._openSocket()
  }

  disconnect(): void {
    this._isStopped = true
    this._clearReconnectTimeout()
    this._closeSocket()
  }

  protected _openSocket(): void {
    this._params.listeners.onStatus({ status: RemoteServerConnectionStatus.CONNECTING })
    const socket = new WebSocket(this._params.url)
    this._socket = socket

    socket.on('open', () => {
      if (this._socket !== socket) {
        return
      }

      this._reconnectAttemptCount = 0
      this._lastErrorMessage = undefined
      this._params.listeners.onStatus({ status: RemoteServerConnectionStatus.CONNECTED })
      this._resetWatchdog()
    })
    socket.on('message', (rawData) => {
      if (this._socket !== socket) {
        return
      }

      this._resetWatchdog()
      this._notifyProviders({ rawData })
    })
    socket.on('ping', () => {
      this._resetWatchdog()
    })
    socket.on('unexpected-response', (_request, response) => {
      this._lastErrorMessage = this._resolveUnexpectedResponseMessage({ statusCode: response.statusCode })
      socket.terminate()
    })
    socket.on('error', (error) => {
      this._lastErrorMessage ??= errorUtil.resolveMessage(error)
    })
    socket.on('close', () => {
      if (this._socket !== socket) {
        return
      }

      this._socket = undefined
      this._clearWatchdog()
      this._params.listeners.onStatus({
        errorMessage: this._lastErrorMessage ?? 'the connection to the remote desktop closed',
        status: RemoteServerConnectionStatus.ERROR,
      })
      this._lastErrorMessage = undefined
      this._scheduleReconnect()
    })
  }

  protected _resolveUnexpectedResponseMessage(params: { statusCode: number | undefined }): string {
    const { statusCode } = params

    if (statusCode === 401) {
      return 'the remote desktop rejected the access key'
    }

    return `the remote desktop answered with status ${String(statusCode)}`
  }

  protected _notifyProviders(params: { rawData: RawData }): void {
    const { rawData } = params
    const parsedJson = this._parseJson({ rawData })
    const parsedMessage = validationUtil.safeParse(parsedJson, remoteServerUsageMessageSchema)

    if (!parsedMessage.success) {
      return
    }

    this._params.listeners.onProviders(parsedMessage.data.usage.providers)
  }

  protected _parseJson(params: { rawData: RawData }): unknown {
    const { rawData } = params
    try {
      return JSON.parse(this._toBuffer({ rawData }).toString('utf8')) as unknown
    } catch {
      return undefined
    }
  }

  protected _toBuffer(params: { rawData: RawData }): Buffer {
    const { rawData } = params

    if (Array.isArray(rawData)) {
      return Buffer.concat(rawData)
    }

    if (rawData instanceof ArrayBuffer) {
      return Buffer.from(rawData)
    }

    return rawData
  }

  protected _closeSocket(): void {
    const socket = this._socket

    if (socket === undefined) {
      return
    }

    this._socket = undefined
    this._clearWatchdog()
    socket.removeAllListeners()
    socket.on('error', () => {
      return undefined
    })
    socket.terminate()
  }

  protected _resetWatchdog(): void {
    this._clearWatchdog()
    this._watchdogTimeout = setTimeout(() => {
      this._lastErrorMessage = 'the remote desktop stopped sending heartbeats'
      this._socket?.terminate()
    }, constant.remoteServer.watchdogTimeoutMs)
  }

  protected _clearWatchdog(): void {
    if (this._watchdogTimeout === undefined) {
      return
    }

    clearTimeout(this._watchdogTimeout)
    this._watchdogTimeout = undefined
  }

  protected _scheduleReconnect(): void {
    if (this._isStopped || this._reconnectTimeout !== undefined) {
      return
    }

    const delayMs = Math.min(
      constant.remoteServer.reconnectBaseDelayMs * 2 ** this._reconnectAttemptCount,
      constant.remoteServer.maxReconnectDelayMs,
    )
    this._reconnectAttemptCount = this._reconnectAttemptCount + 1
    this._reconnectTimeout = setTimeout(() => {
      this._reconnectTimeout = undefined
      this._openSocket()
    }, delayMs)
  }

  protected _clearReconnectTimeout(): void {
    if (this._reconnectTimeout === undefined) {
      return
    }

    clearTimeout(this._reconnectTimeout)
    this._reconnectTimeout = undefined
  }
}
