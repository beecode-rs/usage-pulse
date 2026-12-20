import { SessionProviderMapper } from '#src/shared/business/enum/session-provider-mapper-enum'
import { SessionStatusMapper } from '#src/shared/business/enum/session-status-mapper-enum'
import { type SessionInfo } from '#src/shared/business/model/session-model'
import { constant } from '#src/shared/util/constant'

export class SessionStuckService {
  resolveInactivityMs(params: { nowMs: number; session: SessionInfo }): number | undefined {
    const { nowMs, session } = params
    const lastActivityAt = session.transcript?.lastActivityAt

    if (lastActivityAt === undefined) {
      return undefined
    }

    return Math.max(0, nowMs - lastActivityAt)
  }

  resolveStuckSession(params: { nowMs: number; session: SessionInfo | undefined }): SessionInfo | undefined {
    const { nowMs, session } = params

    if (session === undefined || !this._isStoppable({ session })) {
      return undefined
    }

    const inactivityMs = this.resolveInactivityMs({ nowMs, session })

    if (inactivityMs === undefined || inactivityMs < constant.sessionStuck.minInactivityMs) {
      return undefined
    }

    return session
  }

  protected _isStoppable(params: { session: SessionInfo }): boolean {
    const { session } = params
    const isActive = session.status === SessionStatusMapper.BUSY || session.status === SessionStatusMapper.WAITING

    return session.provider === SessionProviderMapper.OPENCODE && isActive
  }
}
