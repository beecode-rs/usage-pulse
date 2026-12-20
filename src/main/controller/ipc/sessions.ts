import { type IpcMainInvokeEvent } from 'electron'
import { z } from 'zod'

import { sessionsPollServiceSingleton } from '#src/main/business/service/sessions/poll-service-singleton'
import { sessionsServiceSingleton } from '#src/main/business/service/sessions/service-singleton'
import { sessionsSshServiceSingleton } from '#src/main/business/service/sessions/ssh-service-singleton'
import { constant } from '#src/main/util/constant'
import { validationUtil } from '#src/main/util/validation-util'
import { type SessionSnapshot } from '#src/shared/business/model/session-model'

const sessionsFocusParamsSchema = z.object({
  cwd: z.string(),
  hostId: z.string().optional(),
  name: z.string().optional(),
  pid: z.number().optional(),
})
const sessionsInterruptParamsSchema = z.object({
  hostId: z.string().optional(),
  sessionId: z.string().regex(constant.sessions.opencodeQuery.sessionIdRegex, {
    message: constant.sessions.opencodeQuery.invalidSessionIdMessage,
  }),
})
const sessionsTestSshHostParamsSchema = z.object({
  url: z.string().trim().min(1, { message: 'an ssh host url is required' }),
})

export const ipcSessions = {
  focus: async (_event: IpcMainInvokeEvent, rawParams: unknown): Promise<void> => {
    const { cwd, hostId, name, pid } = validationUtil.parse(rawParams, sessionsFocusParamsSchema)

    await sessionsServiceSingleton().focusSession({ cwd, hostId, name, pid })
  },

  getSnapshot: (): SessionSnapshot | undefined => {
    return sessionsPollServiceSingleton().getSnapshot()
  },

  installFocusTool: (): Promise<void> => {
    return sessionsServiceSingleton().installFocusTool()
  },

  interrupt: async (_event: IpcMainInvokeEvent, rawParams: unknown): Promise<void> => {
    const { hostId, sessionId } = validationUtil.parse(rawParams, sessionsInterruptParamsSchema)

    await sessionsServiceSingleton().interruptSession({ hostId, sessionId })
  },

  isFocusSupported: (): Promise<boolean> => {
    return sessionsServiceSingleton().isFocusSupported()
  },

  list: async (): Promise<SessionSnapshot> => {
    return await sessionsPollServiceSingleton().refreshNow({ isRemoteCacheSkipped: true })
  },

  testSshHost: async (_event: IpcMainInvokeEvent, rawParams: unknown): Promise<void> => {
    const { url } = validationUtil.parse(rawParams, sessionsTestSshHostParamsSchema)

    await sessionsSshServiceSingleton().testHost({ url })
  },
}
