import { vi } from 'vitest'

import { httpUtil } from '#src/main/util/http-util'

export const httpUtilContractHarness = {
  async fetchJsonErrorStatus(params: { status: number }): Promise<number> {
    const { status } = params
    const fetchMock = vi.fn(() => {
      return Promise.resolve(new Response('{"ok":false}', { status, statusText: 'Unauthorized' }))
    })
    vi.stubGlobal('fetch', fetchMock)

    try {
      const error = await httpUtil.fetchJson({ url: 'https://example.test/usage' }).then(
        () => {
          return undefined
        },
        (rejection: unknown) => {
          return rejection
        },
      )

      return httpUtil.resolveErrorStatus(error) ?? -1
    } finally {
      vi.unstubAllGlobals()
    }
  },
  async fetchJsonRequestMethod(params: { method?: 'GET' | 'POST' }): Promise<string> {
    const { method } = params
    const requestMethods: string[] = []
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      requestMethods.push(init?.method ?? 'GET')

      return Promise.resolve(new Response('{"interrupted":true}', { status: 200 }))
    })
    vi.stubGlobal('fetch', fetchMock)

    try {
      await httpUtil.fetchJson({ method, url: 'https://example.test/api/session/ses_1/interrupt' })

      return requestMethods[0] ?? ''
    } finally {
      vi.unstubAllGlobals()
    }
  },
}
