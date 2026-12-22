// Covers: the last-update delivery of sessionsClientService
// .subscribeToSessionsFetched. The renderer bridge is stubbed through the
// window global; a subscriber that registers after an update was emitted
// must receive the retained update immediately on subscribe (a remounted
// page gets the effective cycle interval at once) and then live updates
// like the first subscriber.

import { describe, expect, it, vi } from 'vitest'

import { sessionsClientService } from '#src/renderer/src/business/service/sessions-client-service'
import {
  type SessionsFetchedUpdate,
  type SessionsFetchedUpdateListener,
} from '#src/shared/business/model/session-model'

describe('sessionsClientService.subscribeToSessionsFetched', () => {
  it('delivers the retained update to a late subscriber before live updates', () => {
    const listeners: SessionsFetchedUpdateListener[] = []
    vi.stubGlobal('window', {
      usageApi: {
        onSessionsFetchedUpdate: (params: { onUpdate: SessionsFetchedUpdateListener }) => {
          listeners.push(params.onUpdate)

          return vi.fn()
        },
      },
    })

    try {
      const firstUpdates: SessionsFetchedUpdate[] = []
      sessionsClientService.subscribeToSessionsFetched({
        onUpdate: (update) => {
          firstUpdates.push(update)
        },
      })

      const firstUpdate: SessionsFetchedUpdate = { fetchedAt: 1, refreshIntervalMs: 1000 }
      listeners.forEach((listener) => {
        listener(firstUpdate)
      })
      expect(firstUpdates).toEqual([firstUpdate])

      const secondUpdates: SessionsFetchedUpdate[] = []
      sessionsClientService.subscribeToSessionsFetched({
        onUpdate: (update) => {
          secondUpdates.push(update)
        },
      })
      expect(secondUpdates).toEqual([firstUpdate])

      const secondUpdate: SessionsFetchedUpdate = { fetchedAt: 2, refreshIntervalMs: 3000 }
      listeners.forEach((listener) => {
        listener(secondUpdate)
      })

      expect(firstUpdates).toEqual([firstUpdate, secondUpdate])
      expect(secondUpdates).toEqual([firstUpdate, secondUpdate])
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
