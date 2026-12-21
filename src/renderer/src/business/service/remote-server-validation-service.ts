import { type RemoteServerConfig } from '#src/shared/business/model/settings-model'
import { constant } from '#src/shared/util/constant'

export const remoteServerValidationService = {
  normalize: (params: { server: RemoteServerConfig }): RemoteServerConfig => {
    const { server } = params

    return { ...server, host: server.host.trim(), name: server.name.trim(), token: server.token.trim() }
  },

  resolveValidationError: (params: {
    otherServers: RemoteServerConfig[]
    server: RemoteServerConfig
  }): string | undefined => {
    const { otherServers, server } = params
    const name = server.name.trim()

    if (name === '') {
      return 'Enter a unique name for this remote desktop.'
    }

    const isNameTaken = otherServers.some((otherServer) => {
      return otherServer.id !== server.id && otherServer.name.trim().toLowerCase() === name.toLowerCase()
    })

    if (isNameTaken) {
      return `A remote desktop named "${name}" already exists.`
    }

    if (server.host.trim() === '') {
      return 'Enter the host or IP address of the remote desktop.'
    }

    if (!Number.isInteger(server.port) || server.port < 1 || server.port > constant.mobileServer.maxPort) {
      return `Enter a port between 1 and ${String(constant.mobileServer.maxPort)}.`
    }

    if (server.token.trim() === '') {
      return 'Enter the access key shown on the Mobile page of the remote desktop.'
    }

    return undefined
  },
}
