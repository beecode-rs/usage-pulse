import { type SessionInfo } from '#src/shared/business/model/session-model'

export const sessionsMachineHostnameService = {
  stampSessions: (params: { machineHostname: string | undefined; sessions: SessionInfo[] }): SessionInfo[] => {
    const { machineHostname, sessions } = params

    if (machineHostname === undefined) {
      return sessions
    }

    return sessions.map((session) => {
      return { ...session, machineHostname }
    })
  },
}
