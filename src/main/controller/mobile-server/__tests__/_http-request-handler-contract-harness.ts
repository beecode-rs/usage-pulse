// Contract for the mobile server HTTP request handler.
// The contractor resolves flat callable subjects, so the terms drive the
// scenario functions in __tests__/_http-request-handler-contract-harness.ts.
// The harness serves one HttpRequestHandler on a bare node:http server (port 0),
// spies the settings repo fetch with the test token and getHistoryGroup on the
// usage dashboard service (recording its calls and answering one history
// fixture, or rejecting with the given message), so no database or remote
// desktop is needed. Each scenario answers a flat summary of the response,
// because the contractor compares top-level scalars and scalar arrays only.

import { type Server, createServer } from 'node:http'
import { vi } from 'vitest'
import { z } from 'zod'

vi.mock('electron', () => ({
  app: {
    getPath: (): string => '/tmp/usage-pulse-http-request-handler-contract',
    getVersion: (): string => '0.6.1-test',
  },
}))

import { settingsRepoSingleton } from '#src/main/business/repo/settings-repo-singleton'
import { usageHistoryGroupDetailSchema } from '#src/main/business/schema/mobile-api-schema'
import { usageDashboardService } from '#src/main/business/service/usage-dashboard-service'
import { HttpRequestHandler } from '#src/main/controller/mobile-server/http-request-handler'
import { UsageWindowKindMapper } from '#src/shared/business/enum/usage-window-kind-mapper-enum'
import { SettingsModel } from '#src/shared/business/model/settings-model'
import { type UsageHistoryGroupDetailModel } from '#src/shared/business/model/usage-history-model'

const TEST_TOKEN = 'test-token'

const errorBodySchema = z.object({ error: z.string() })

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

type HistoryCall = { groupIndex: number; trackerId: string; windowKind: UsageWindowKindMapper }

// Flat view of one tracker history response: the status, the calls the handler made to the
// shared lookup, and either the history keys of a 200 body or the error message of any other body.
// The optional keys stay undefined for the bodies they do not describe.
type HistoryResponseSummary = {
  bodyError?: string
  bodyGroupCount?: number
  bodyGroupIndex?: number
  bodySamplesCount?: number
  bodyUsedPercents?: number[]
  historyGroupIndexes: number[]
  historyTrackerIds: string[]
  historyWindowKinds: string[]
  status: number
}

const closeServer = async (params: { server: Server }): Promise<void> => {
  const { server } = params

  await new Promise<void>((resolve) => {
    server.close(() => {
      resolve()
    })
  })
}

const resolveServerPort = async (params: { server: Server }): Promise<number> => {
  const { server } = params

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve()
    })
  })
  const address = server.address()

  if (address === null || typeof address === 'string') {
    throw new Error('the test http server did not bind a tcp port')
  }

  return address.port
}

const withStartedServer = async <RESULT>(params: {
  run: (params: { port: number }) => Promise<RESULT>
}): Promise<RESULT> => {
  const settings = new SettingsModel({
    settings: { ...new SettingsModel(), mobileServerToken: TEST_TOKEN },
  })
  const fetchSpy = vi.spyOn(settingsRepoSingleton(), 'fetch').mockReturnValue(settings)
  // The same wiring the mobile server service uses: one handler takes every request.
  const handler = new HttpRequestHandler()
  const server = createServer((request, response) => {
    void handler.handleRequest({ request, response })
  })
  const port = await resolveServerPort({ server })

  try {
    return await params.run({ port })
  } finally {
    await closeServer({ server })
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
  port: number
  tokenVia: string
}): Promise<{ body: unknown; status: number }> => {
  const { body, port, tokenVia } = params
  const headers: Record<string, string> = {}
  let url = `http://127.0.0.1:${String(port)}/api/tracker/history`

  if (tokenVia === 'bearer') {
    headers.authorization = `Bearer ${TEST_TOKEN}`
  }

  if (tokenVia === 'query') {
    url = `${url}?token=${TEST_TOKEN}`
  }

  const response = await fetch(url, resolveFetchInit({ body, headers, method: 'POST' }))

  return { body: await response.json(), status: response.status }
}

const summarizeHistoryResponse = (params: {
  body: unknown
  historyCalls: HistoryCall[]
  status: number
}): HistoryResponseSummary => {
  const { body, historyCalls, status } = params
  const summary: HistoryResponseSummary = {
    historyGroupIndexes: historyCalls.map((call) => {
      return call.groupIndex
    }),
    historyTrackerIds: historyCalls.map((call) => {
      return call.trackerId
    }),
    historyWindowKinds: historyCalls.map((call) => {
      return call.windowKind
    }),
    status,
  }
  // The 200 body is the history model itself, so it must parse as one without any wrapper.
  const parsedHistory = usageHistoryGroupDetailSchema.safeParse(body)

  if (parsedHistory.success) {
    const history = parsedHistory.data

    return {
      ...summary,
      bodyGroupCount: history.groupCount,
      bodyGroupIndex: history.groupIndex,
      bodySamplesCount: history.samples.length,
      bodyUsedPercents: history.samples.map((sample) => {
        return sample.usedPercent
      }),
    }
  }

  const parsedError = errorBodySchema.safeParse(body)

  if (parsedError.success) {
    return { ...summary, bodyError: parsedError.data.error }
  }

  return summary
}

export const httpRequestHandlerContractHarness = {
  async trackerHistoryResponse(params: {
    body: unknown
    lookupErrorMessage?: string
    tokenVia: string
  }): Promise<HistoryResponseSummary> {
    const { body, lookupErrorMessage, tokenVia } = params
    const historyCalls: HistoryCall[] = []
    const getHistoryGroupSpy = vi.spyOn(usageDashboardService, 'getHistoryGroup').mockImplementation((callParams) => {
      const { groupIndex, trackerId, windowKind } = callParams

      historyCalls.push({ groupIndex, trackerId, windowKind })

      if (lookupErrorMessage !== undefined) {
        return Promise.reject(new Error(lookupErrorMessage))
      }

      return Promise.resolve(historyFixture)
    })

    try {
      return await withStartedServer({
        run: async ({ port }) => {
          const response = await fetchApiResponse({ body, port, tokenVia })

          return summarizeHistoryResponse({ body: response.body, historyCalls, status: response.status })
        },
      })
    } finally {
      getHistoryGroupSpy.mockRestore()
    }
  },
}
