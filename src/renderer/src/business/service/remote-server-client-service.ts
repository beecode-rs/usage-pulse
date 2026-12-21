export const remoteServerClientService = {
  testConnection: (params: { host: string; port: number; token: string }): Promise<string> => {
    const { host, port, token } = params

    return window.usageApi.testRemoteServer({ host: host.trim(), port, token: token.trim() })
  },
}
