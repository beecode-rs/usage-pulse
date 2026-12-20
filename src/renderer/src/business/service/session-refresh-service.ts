import { sessionPresentationService } from '#src/renderer/src/business/service/session-presentation-service'
import { sessionsClientService } from '#src/renderer/src/business/service/sessions-client-service'
import { type SessionInfo, type SessionSnapshot } from '#src/shared/business/model/session-model'
import { SessionStuckService } from '#src/shared/business/service/session-stuck-service'

export class SessionRefreshService {
  protected readonly _sessionStuckService = new SessionStuckService()

  async refreshSession(params: {
    nowMs: number
    onSnapshot: (snapshot: SessionSnapshot) => void
    onStuckSession: (session: SessionInfo) => void
    session: SessionInfo
  }): Promise<void> {
    const { nowMs, onSnapshot, onStuckSession, session } = params
    const snapshot = await sessionsClientService.listSessions()
    const refreshedSession = this._findSessionByKey({ session, sessions: snapshot.sessions })

    onSnapshot(snapshot)

    const stuckSession = this._sessionStuckService.resolveStuckSession({ nowMs, session: refreshedSession })

    if (stuckSession === undefined) {
      return
    }

    onStuckSession(stuckSession)
  }

  async stopSession(params: { onSnapshot: (snapshot: SessionSnapshot) => void; session: SessionInfo }): Promise<void> {
    const { onSnapshot, session } = params

    await sessionsClientService.interruptSession({ hostId: session.hostId, sessionId: session.sessionId })
    onSnapshot(await sessionsClientService.listSessions())
  }

  protected _findSessionByKey(params: { session: SessionInfo; sessions: SessionInfo[] }): SessionInfo | undefined {
    const { session, sessions } = params
    const sessionKey = sessionPresentationService.resolveSessionKey({ session })

    return sessions.find((candidate) => {
      return sessionPresentationService.resolveSessionKey({ session: candidate }) === sessionKey
    })
  }
}
