import { config } from '#src/main/util/config'
import { constant } from '#src/main/util/constant'
import { errorUtil } from '#src/shared/util/error-util'

type HttpMethod = 'GET' | 'POST'

const requestJson = async (params: {
  body?: string
  headers: Record<string, string>
  method: 'GET' | 'POST'
  timeoutMs: number
  url: string
}): Promise<unknown> => {
  const { body, headers, method, timeoutMs, url } = params
  const abortController = new AbortController()

  const timeoutId = setTimeout(() => {
    abortController.abort()
  }, timeoutMs)

  try {
    const response = await fetch(url, { body, headers, method, signal: abortController.signal })

    if (!response.ok) {
      throw Object.assign(new Error(await resolveFailureMessage({ response })), { status: response.status })
    }

    return await response.json()
  } catch (error) {
    throw Object.assign(new Error(`request to ${url} failed: ${errorUtil.resolveMessage(error)}`), {
      isTimedOut: abortController.signal.aborted,
      status: (error as { status?: unknown }).status,
    })
  } finally {
    clearTimeout(timeoutId)
  }
}

const resolveFailureMessage = async (params: { response: Response }): Promise<string> => {
  const { response } = params
  const statusMessage = `request failed with status ${String(response.status)} ${response.statusText}`
  const responseText = (await response.text().catch(() => '')).trim()

  if (responseText === '') {
    return statusMessage
  }

  return `${statusMessage}: ${responseText.slice(0, constant.http.errorBodyMaxLength)}`
}

export const httpUtil = {
  fetchJson: async (params: {
    headers?: Record<string, string>
    method?: HttpMethod
    timeoutMs?: number
    url: string
  }): Promise<unknown> => {
    const { headers = {}, method = 'GET', timeoutMs = config.httpTimeoutMs, url } = params

    return await requestJson({ headers, method, timeoutMs, url })
  },

  isTimedOutError: (error: unknown): boolean => {
    return (error as { isTimedOut?: unknown } | undefined)?.isTimedOut === true
  },

  postJson: async (params: {
    body: unknown
    headers?: Record<string, string>
    timeoutMs?: number
    url: string
  }): Promise<unknown> => {
    const { body, headers = {}, timeoutMs = config.httpTimeoutMs, url } = params

    return await requestJson({
      body: JSON.stringify(body),
      headers: { ...headers, ['Content-Type']: 'application/json' },
      method: 'POST',
      timeoutMs,
      url,
    })
  },

  resolveErrorStatus: (error: unknown): number | undefined => {
    const status = (error as { status?: unknown } | undefined)?.status

    if (typeof status === 'number') {
      return status
    }

    return undefined
  },
}
