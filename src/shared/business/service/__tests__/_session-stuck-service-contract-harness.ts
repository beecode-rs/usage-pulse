// Contract harness for SessionStuckService. The service is a class whose
// resolveStuckSession reaches its sibling method and a protected helper through
// this, so the harness re-exposes both public methods as bound calls. The
// runner compares results through JSON.stringify, so resolveStuckSession would
// have to echo the whole session object back in the exact key order of the
// term; the harness narrows it to the sessionId of the stuck session it
// returned, which pins the decision (undefined for "not stuck") without
// depending on object key order.

import { type SessionInfo } from '#src/shared/business/model/session-model'
import { SessionStuckService } from '#src/shared/business/service/session-stuck-service'

const sessionStuckService = new SessionStuckService()

export const sessionStuckServiceContractHarness = {
  resolveInactivityMs: (params: { nowMs: number; session: SessionInfo }): number | undefined => {
    return sessionStuckService.resolveInactivityMs(params)
  },
  resolveStuckSession: (params: { nowMs: number; session: SessionInfo | undefined }): string | undefined => {
    return sessionStuckService.resolveStuckSession(params)?.sessionId
  },
}
