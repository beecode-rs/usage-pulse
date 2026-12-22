import { type IpcMainInvokeEvent } from 'electron'
import { z } from 'zod'

import { windowVisibilityTrackerSingleton } from '#src/main/lib/window-visibility-tracker-singleton'
import { validationUtil } from '#src/main/util/validation-util'

const windowSetRendererVisibilityParamsSchema = z.object({ isVisible: z.boolean() })

export const ipcWindow = {
  setRendererVisibility: (_event: IpcMainInvokeEvent, rawParams: unknown): Promise<void> => {
    const { isVisible } = validationUtil.parse(rawParams, windowSetRendererVisibilityParamsSchema)

    windowVisibilityTrackerSingleton().setIsRendererVisible({ isVisible })

    return Promise.resolve()
  },
}
