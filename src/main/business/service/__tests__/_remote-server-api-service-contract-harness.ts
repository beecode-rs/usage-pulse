// Contract for the remote server api service history request.
// The contractor resolves flat callable subjects, so the terms drive the
// scenario functions in __tests__/_remote-server-api-service-contract-harness.ts.
// The harness spies postJson on the http util (the one seam the service sends
// through): it records the request the service handed over and answers one
// history fixture, an answer that does not fit, or the error the http util
// attaches a status or a timeout flag to, so no remote desktop is needed.
// Each scenario answers a flat summary, because the contractor compares
// top-level scalars and scalar arrays only.

import { type MockInstance, vi } from 'vitest'
import { z } from 'zod'

import { remoteServerApiService } from '#src/main/business/service/remote-server-api-service'
import { httpUtil } from '#src/main/util/http-util'
import { UsageWindowKindMapper } from '#src/shared/business/enum/usage-window-kind-mapper-enum'
import { type RemoteServerConfig } from '#src/shared/business/model/settings-model'
import { type UsageHistoryGroupDetailModel } from '#src/shared/business/model/usage-history-model'
import { errorUtil } from '#src/shared/util/error-util'

const serverFixture: RemoteServerConfig = {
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

// One request the service handed to the http util, flattened for the contract summary.
type PostJsonCall = { authorization: string; body: unknown; timeoutMs: number; url: string }

// How a history request ended: a rejection carrying the error's name and message, or no rejection.
type HistoryOutcome = { errorName?: string; errorMessage?: string; rejected: boolean }

const requestBodySchema = z.object({
  groupIndex: z.number(),
  trackerId: z.string(),
  windowKind: z.enum(UsageWindowKindMapper),
})

const failureParams: HistoryParams = {
  groupIndex: 0,
  trackerId: 'tracker-main',
  windowKind: UsageWindowKindMapper.FIVE_HOUR_WINDOW,
}

// Runs one history request against the fixture server and reports whether it rejected.
const resolveOutcome = async (params: HistoryParams): Promise<HistoryOutcome> => {
  try {
    await remoteServerApiService.getHistory({ endpoint: serverFixture, ...params })

    return { rejected: false }
  } catch (error) {
    const outcome: HistoryOutcome = { errorMessage: errorUtil.resolveMessage(error), rejected: true }

    if (error instanceof Error) {
      outcome.errorName = error.name
    }

    return outcome
  }
}

// Answers every request with the fixture, recording what the service asked to send.
const spyOnPostJson = (params: { calls: PostJsonCall[] }): MockInstance<typeof httpUtil.postJson> => {
  const { calls } = params

  return vi.spyOn(httpUtil, 'postJson').mockImplementation((callParams) => {
    const { body, headers = {}, timeoutMs = 0, url } = callParams

    calls.push({ authorization: headers.authorization ?? '', body, timeoutMs, url })

    return Promise.resolve(historyFixture)
  })
}

export const remoteServerApiServiceContractHarness = {
  async getHistoryInvalidResponse(params: { response: unknown }): Promise<{ errorName: string; rejected: boolean }> {
    const postJsonSpy = vi.spyOn(httpUtil, 'postJson').mockResolvedValue(params.response)

    try {
      const outcome = await resolveOutcome(failureParams)

      return { errorName: outcome.errorName ?? '', rejected: outcome.rejected }
    } finally {
      postJsonSpy.mockRestore()
    }
  },

  async getHistoryRequest(params: HistoryParams): Promise<{
    groupCount: number
    groupIndex: number
    requestAuthorization: string
    requestBodyGroupIndex: number
    requestBodyTrackerId: string
    requestBodyWindowKind: UsageWindowKindMapper
    requestTimeoutMs: number
    requestUrl: string
    samplesCount: number
    usedPercents: number[]
  }> {
    const calls: PostJsonCall[] = []
    const postJsonSpy = spyOnPostJson({ calls })

    try {
      const history = await remoteServerApiService.getHistory({ endpoint: serverFixture, ...params })
      const [call] = calls

      if (call === undefined) {
        throw new Error('the http util was not called')
      }

      const requestBody = requestBodySchema.parse(call.body)

      return {
        groupCount: history.groupCount,
        groupIndex: history.groupIndex,
        requestAuthorization: call.authorization,
        requestBodyGroupIndex: requestBody.groupIndex,
        requestBodyTrackerId: requestBody.trackerId,
        requestBodyWindowKind: requestBody.windowKind,
        requestTimeoutMs: call.timeoutMs,
        requestUrl: call.url,
        samplesCount: history.samples.length,
        usedPercents: history.samples.map((sample) => {
          return sample.usedPercent
        }),
      }
    } finally {
      postJsonSpy.mockRestore()
    }
  },

  async getHistoryRequestFailure(params: {
    isTimedOut?: boolean
    status?: number
  }): Promise<{ errorMessage: string; rejected: boolean }> {
    // The shape the http util rejects with: a message plus the status and the timeout flag.
    const failure = Object.assign(new Error('request to the remote desktop failed'), {
      isTimedOut: params.isTimedOut ?? false,
      status: params.status,
    })
    const postJsonSpy = vi.spyOn(httpUtil, 'postJson').mockRejectedValue(failure)

    try {
      const outcome = await resolveOutcome(failureParams)

      return { errorMessage: outcome.errorMessage ?? '', rejected: outcome.rejected }
    } finally {
      postJsonSpy.mockRestore()
    }
  },
}
