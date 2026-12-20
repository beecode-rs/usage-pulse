import { vi } from 'vitest'

import { UsageProviderZai } from '#src/main/business/service/usage-provider/zai'
import { ProviderIdMapper } from '#src/shared/business/enum/provider-id-mapper-enum'
import { type TrackerConfig } from '#src/shared/business/model/settings-model'
import { type TrackerTriggerResult } from '#src/shared/business/model/tracker-trigger-model'
import { type UsageWindow } from '#src/shared/business/model/usage-model'
import { errorUtil } from '#src/shared/util/error-util'

type PostJsonOutcome = { errorMessage: string; isTimedOut: boolean } | { response: unknown }

type PostJsonRequest = { body: unknown; headers?: Record<string, string>; timeoutMs?: number; url: string }

const httpUtilMockState = vi.hoisted(
  (): { fetchJsonResponse: unknown; postJsonOutcome: unknown; postJsonRequests: unknown[] } => {
    return { fetchJsonResponse: undefined, postJsonOutcome: undefined, postJsonRequests: [] }
  },
)

vi.mock('#src/main/util/http-util', () => {
  return {
    httpUtil: {
      fetchJson: (): Promise<unknown> => Promise.resolve(httpUtilMockState.fetchJsonResponse),
      isTimedOutError: (error: unknown): boolean => {
        return (error as { isTimedOut?: unknown } | undefined)?.isTimedOut === true
      },
      postJson: (request: PostJsonRequest): Promise<unknown> => {
        httpUtilMockState.postJsonRequests.push(request)
        const outcome = httpUtilMockState.postJsonOutcome as PostJsonOutcome

        if ('response' in outcome) {
          return Promise.resolve(outcome.response)
        }

        return Promise.reject(Object.assign(new Error(outcome.errorMessage), { isTimedOut: outcome.isTimedOut }))
      },
    },
  }
})

type FetchUsageOutcome = { errorMessage: string } | { windows: UsageWindow[] }

type TriggerWindowOutcome = {
  requests: unknown[]
  result: Omit<TrackerTriggerResult, 'durationMs'>
}

const resolveZaiTracker = (params: {
  accessToken: string
  triggerModel: string
  triggerPrompt: string
}): TrackerConfig => {
  const { accessToken, triggerModel, triggerPrompt } = params

  return {
    accessToken,
    id: 'zai-tracker',
    isAutoRefreshPaused: false,
    name: 'z.ai',
    offHoursRefreshIntervalMs: 60_000,
    providerId: ProviderIdMapper.ZAI,
    triggerModel,
    triggerPrompt,
    workHoursEndMs: 0,
    workHoursRefreshIntervalMs: 60_000,
    workHoursStartMs: 0,
  }
}

export const usageProviderZaiContractHarness = {
  fetchUsage: async (params: { accessToken: string; response: unknown }): Promise<FetchUsageOutcome> => {
    const { accessToken, response } = params
    httpUtilMockState.fetchJsonResponse = response

    try {
      return { windows: await new UsageProviderZai().fetchUsage({ accessToken }) }
    } catch (error) {
      return { errorMessage: errorUtil.resolveMessage(error) }
    }
  },

  triggerWindow: async (params: {
    accessToken: string
    postJsonOutcome: PostJsonOutcome
    triggerModel: string
    triggerPrompt: string
  }): Promise<TriggerWindowOutcome> => {
    const { accessToken, postJsonOutcome, triggerModel, triggerPrompt } = params
    httpUtilMockState.postJsonOutcome = postJsonOutcome
    httpUtilMockState.postJsonRequests = []
    const { durationMs: _durationMs, ...result } = await new UsageProviderZai().triggerWindow({
      tracker: resolveZaiTracker({ accessToken, triggerModel, triggerPrompt }),
    })

    return { requests: httpUtilMockState.postJsonRequests, result }
  },
}
