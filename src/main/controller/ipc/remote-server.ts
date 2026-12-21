import { type IpcMainInvokeEvent } from 'electron'
import { z } from 'zod'

import { remoteUsageServiceSingleton } from '#src/main/business/service/remote-usage-service-singleton'
import { validationUtil } from '#src/main/util/validation-util'

const remoteServerTestParamsSchema = z.object({
  host: z.string().trim().min(1),
  port: z.number().int().min(1).max(65_535),
  token: z.string().trim().min(1),
})

export const ipcRemoteServer = {
  test: async (_event: IpcMainInvokeEvent, rawParams: unknown): Promise<string> => {
    const { host, port, token } = validationUtil.parse(rawParams, remoteServerTestParamsSchema)

    return await remoteUsageServiceSingleton().testConnection({ host, port, token })
  },
}
