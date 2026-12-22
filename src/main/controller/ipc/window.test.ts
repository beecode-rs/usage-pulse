// Covers: the WINDOW_SET_RENDERER_VISIBILITY ipc handler. The handler is a
// plain function taking the event it ignores, so the tests call it directly:
// a valid payload reaches the singleton window visibility tracker (observed
// through the combined visibility), and an invalid payload throws before the
// tracker is touched (ipcMain.handle turns a synchronous throw into the
// rejected invoke promise on the renderer side).

import type { IpcMainInvokeEvent } from 'electron'
import { describe, expect, it } from 'vitest'

import { ipcWindow } from '#src/main/controller/ipc/window'
import { windowVisibilityTrackerSingleton } from '#src/main/lib/window-visibility-tracker-singleton'

const dummyEvent = undefined as unknown as IpcMainInvokeEvent

describe('ipcWindow.setRendererVisibility', () => {
  it('passes a valid payload through to the window visibility tracker', async () => {
    const tracker = windowVisibilityTrackerSingleton()
    tracker.setIsShown({ isShown: false })
    tracker.setIsRendererVisible({ isVisible: true })
    tracker.setIsShown({ isShown: true })

    try {
      await expect(ipcWindow.setRendererVisibility(dummyEvent, { isVisible: false })).resolves.toBeUndefined()

      expect(tracker.getIsVisible()).toBe(false)
    } finally {
      tracker.setIsRendererVisible({ isVisible: true })
      tracker.setIsShown({ isShown: false })
    }
  })

  it('throws on an invalid payload before the tracker is touched', () => {
    const tracker = windowVisibilityTrackerSingleton()
    tracker.setIsRendererVisible({ isVisible: true })
    tracker.setIsShown({ isShown: true })

    try {
      // The handler throws synchronously (ipcMain.handle turns that into the
      // rejected invoke promise on the renderer side).
      expect(() => {
        ipcWindow.setRendererVisibility(dummyEvent, {})
      }).toThrow()
      expect(() => {
        ipcWindow.setRendererVisibility(dummyEvent, { isVisible: 'yes' })
      }).toThrow()

      expect(tracker.getIsVisible()).toBe(true)
    } finally {
      tracker.setIsShown({ isShown: false })
    }
  })
})
