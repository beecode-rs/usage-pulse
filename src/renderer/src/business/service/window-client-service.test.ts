// Covers: windowClientService.setRendererVisibility swallowing an invoke
// rejection. The renderer bridge is stubbed through the window global: a
// rejected invoke resolves to undefined (the renderer visibility report is
// best-effort), and a successful invoke passes the payload through.

import { describe, expect, it, vi } from 'vitest'

import { windowClientService } from '#src/renderer/src/business/service/window-client-service'

describe('windowClientService.setRendererVisibility', () => {
  it('resolves to undefined when the invoke rejects', async () => {
    const setWindowRendererVisibility = vi.fn().mockRejectedValue(new Error('scenario ipc failure'))
    vi.stubGlobal('window', {
      usageApi: { setWindowRendererVisibility },
    })

    try {
      await expect(windowClientService.setRendererVisibility({ isVisible: false })).resolves.toBeUndefined()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('passes the payload through on a successful invoke', async () => {
    const setWindowRendererVisibility = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('window', {
      usageApi: { setWindowRendererVisibility },
    })

    try {
      await expect(windowClientService.setRendererVisibility({ isVisible: true })).resolves.toBeUndefined()

      expect(setWindowRendererVisibility).toHaveBeenCalledWith({ isVisible: true })
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
