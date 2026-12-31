import { type z } from 'zod'

import {
  remoteServerHealthResponseSchema,
  remoteServerHistoryResponseSchema,
  remoteServerStateResponseSchema,
} from '#src/main/business/schema/remote-server-api-schema'
import { constant } from '#src/main/util/constant'
import { httpUtil } from '#src/main/util/http-util'
import { validationUtil } from '#src/main/util/validation-util'
import { type UsageWindowKindMapper } from '#src/shared/business/enum/usage-window-kind-mapper-enum'
import { type RemoteServerConfig } from '#src/shared/business/model/settings-model'
import { type UsageHistoryGroupDetailModel } from '#src/shared/business/model/usage-history-model'
import { type ProviderSnapshot } from '#src/shared/business/model/usage-model'

type RemoteServerEndpoint = Pick<RemoteServerConfig, 'host' | 'port' | 'token'>

const normalizeHost = (host: string): string => {
  return host
    .trim()
    .replace(constant.remoteServer.urlSchemeRegex, '')
    .replace(constant.remoteServer.trailingSlashRegex, '')
}

const resolveBaseUrl = (endpoint: RemoteServerEndpoint): string => {
  return `http://${normalizeHost(endpoint.host)}:${String(endpoint.port)}`
}

const resolveAuthHeaders = (endpoint: RemoteServerEndpoint): Record<string, string> => {
  return { authorization: `Bearer ${endpoint.token}` }
}

const resolveRequestError = (error: unknown): Error => {
  if (httpUtil.resolveErrorStatus(error) === 401) {
    return new Error('the remote desktop rejected the access key')
  }

  if (httpUtil.isTimedOutError(error)) {
    return new Error('the remote desktop did not answer in time')
  }

  if (error instanceof Error) {
    return error
  }

  return new Error('the remote desktop request failed')
}

const postAction = async <T extends z.ZodType>(params: {
  body: unknown
  endpoint: RemoteServerEndpoint
  path: string
  schema: T
}): Promise<z.infer<T>> => {
  const { body, endpoint, path, schema } = params

  try {
    const response = await httpUtil.postJson({
      body,
      headers: resolveAuthHeaders(endpoint),
      timeoutMs: constant.remoteServer.actionTimeoutMs,
      url: `${resolveBaseUrl(endpoint)}${path}`,
    })

    return validationUtil.parse(response, schema)
  } catch (error) {
    throw resolveRequestError(error)
  }
}

export const remoteServerApiService = {
  checkHealth: async (params: { endpoint: RemoteServerEndpoint }): Promise<string> => {
    const { endpoint } = params

    try {
      const response = await httpUtil.fetchJson({
        headers: resolveAuthHeaders(endpoint),
        timeoutMs: constant.remoteServer.requestTimeoutMs,
        url: `${resolveBaseUrl(endpoint)}/api/health`,
      })

      return validationUtil.parse(response, remoteServerHealthResponseSchema).appVersion
    } catch (error) {
      throw resolveRequestError(error)
    }
  },

  getHistory: async (params: {
    endpoint: RemoteServerEndpoint
    groupIndex: number
    trackerId: string
    windowKind: UsageWindowKindMapper
  }): Promise<UsageHistoryGroupDetailModel> => {
    const { endpoint, groupIndex, trackerId, windowKind } = params

    return await postAction({
      body: { groupIndex, trackerId, windowKind },
      endpoint,
      path: '/api/tracker/history',
      schema: remoteServerHistoryResponseSchema,
    })
  },

  refreshTracker: async (params: {
    endpoint: RemoteServerEndpoint
    trackerId: string
  }): Promise<ProviderSnapshot[]> => {
    const { endpoint, trackerId } = params
    const response = await postAction({
      body: { trackerId },
      endpoint,
      path: '/api/tracker/refresh',
      schema: remoteServerStateResponseSchema,
    })

    return response.usage.providers
  },

  resolveWsUrl: (params: { endpoint: RemoteServerEndpoint }): string => {
    const { endpoint } = params

    return `ws://${normalizeHost(endpoint.host)}:${String(endpoint.port)}/ws?token=${encodeURIComponent(endpoint.token)}`
  },

  setTrackerPaused: async (params: {
    endpoint: RemoteServerEndpoint
    isAutoRefreshPaused: boolean
    trackerId: string
  }): Promise<ProviderSnapshot[]> => {
    const { endpoint, isAutoRefreshPaused, trackerId } = params
    const response = await postAction({
      body: { isAutoRefreshPaused, trackerId },
      endpoint,
      path: '/api/tracker/set-paused',
      schema: remoteServerStateResponseSchema,
    })

    return response.usage.providers
  },

  triggerTracker: async (params: {
    endpoint: RemoteServerEndpoint
    trackerId: string
  }): Promise<ProviderSnapshot[]> => {
    const { endpoint, trackerId } = params
    const response = await postAction({
      body: { trackerId },
      endpoint,
      path: '/api/tracker/trigger',
      schema: remoteServerStateResponseSchema,
    })

    return response.usage.providers
  },
}
