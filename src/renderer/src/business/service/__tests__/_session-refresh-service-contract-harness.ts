// Contract harness for SessionRefreshService. The service talks to the main
// process through sessionsClientService (window.usageApi), which does not exist
// under the contract runner, so the harness mocks that module with a scripted
// client: every listSessions call answers the next snapshot of the scenario,
// and interruptSession either resolves or rejects. The service reports through
// the two callbacks its callers pass in, so the harness collects the session
// ids of every stored snapshot and of every stuck-session callback into
// comparable lists.

import { vi } from 'vitest'

import { SessionRefreshService } from '#src/renderer/src/business/service/session-refresh-service'
import { type SessionInfo, type SessionSnapshot } from '#src/shared/business/model/session-model'
import { errorUtil } from '#src/shared/util/error-util'

type InterruptCall = { hostId: string | undefined; sessionId: string }

type RefreshSessionOutcome = {
  errorMessage?: string
  storedSessionIds: string[][]
  stuckSessionIds: string[]
}

type Scenario = {
  interruptError?: Error
  listError?: Error
  otherSessions?: SessionInfo[]
  refreshedSession?: SessionInfo
  session: SessionInfo
}

type StopSessionOutcome = {
  errorMessage?: string
  interruptCalls: InterruptCall[]
  storedSessionIds: string[][]
}

const sessionsClientState = vi.hoisted(
  (): {
    interruptCalls: InterruptCall[]
    interruptError: Error | undefined
    listError: Error | undefined
    snapshots: SessionSnapshot[]
  } => {
    return { interruptCalls: [], interruptError: undefined, listError: undefined, snapshots: [] }
  },
)

vi.mock('#src/renderer/src/business/service/sessions-client-service', () => {
  return {
    sessionsClientService: {
      interruptSession: (params: { hostId?: string; sessionId: string }): Promise<void> => {
        sessionsClientState.interruptCalls.push({ hostId: params.hostId, sessionId: params.sessionId })

        if (sessionsClientState.interruptError !== undefined) {
          return Promise.reject(sessionsClientState.interruptError)
        }

        return Promise.resolve()
      },
      listSessions: (): Promise<SessionSnapshot> => {
        if (sessionsClientState.listError !== undefined) {
          return Promise.reject(sessionsClientState.listError)
        }

        return Promise.resolve(
          sessionsClientState.snapshots.shift() ?? { fetchedAt: 0, sessions: [], unreachableHosts: [] },
        )
      },
    },
  }
})

const resolveSessionIds = (params: { sessions: SessionInfo[] }): string[] => {
  const { sessions } = params

  return sessions.map((session) => {
    return session.sessionId
  })
}

const resolveSnapshot = (params: { fetchedAt: number; session: SessionInfo | undefined }): SessionSnapshot => {
  const { fetchedAt, session } = params
  const sessions = session === undefined ? [] : [session]

  return { fetchedAt, sessions, unreachableHosts: [] }
}

const resetSessionsClientState = (params: {
  interruptError: Error | undefined
  listError: Error | undefined
  snapshots: SessionSnapshot[]
}): void => {
  const { interruptError, listError, snapshots } = params

  sessionsClientState.interruptCalls = []
  sessionsClientState.interruptError = interruptError
  sessionsClientState.listError = listError
  sessionsClientState.snapshots = snapshots
}

type SnapshotCollector = {
  storeSnapshot: (snapshot: SessionSnapshot) => void
  storedSessionIds: string[][]
}

const collectStoredSessionIds = (): SnapshotCollector => {
  const storedSessionIds: string[][] = []

  return {
    storedSessionIds,
    storeSnapshot: (snapshot: SessionSnapshot): void => {
      storedSessionIds.push(resolveSessionIds({ sessions: snapshot.sessions }))
    },
  }
}

export const sessionRefreshServiceContractHarness = {
  refreshSession: async (params: Scenario & { nowMs: number }): Promise<RefreshSessionOutcome> => {
    const { listError, nowMs, otherSessions = [], refreshedSession, session } = params
    const listedSessions = [...otherSessions, ...(refreshedSession === undefined ? [] : [refreshedSession])]
    const { storedSessionIds, storeSnapshot } = collectStoredSessionIds()
    const stuckSessionIds: string[] = []

    resetSessionsClientState({
      interruptError: undefined,
      listError,
      snapshots: [{ fetchedAt: nowMs, sessions: listedSessions, unreachableHosts: [] }],
    })

    try {
      await new SessionRefreshService().refreshSession({
        nowMs,
        onSnapshot: storeSnapshot,
        onStuckSession: (stuckSession) => {
          stuckSessionIds.push(stuckSession.sessionId)
        },
        session,
      })
    } catch (error) {
      return { errorMessage: errorUtil.resolveMessage(error), storedSessionIds: [], stuckSessionIds: [] }
    }

    return { storedSessionIds, stuckSessionIds }
  },
  stopSession: async (params: Scenario): Promise<StopSessionOutcome> => {
    const { interruptError, listError, refreshedSession, session } = params
    const { storedSessionIds, storeSnapshot } = collectStoredSessionIds()

    resetSessionsClientState({
      interruptError,
      listError,
      snapshots: [resolveSnapshot({ fetchedAt: 0, session: refreshedSession })],
    })

    try {
      await new SessionRefreshService().stopSession({ onSnapshot: storeSnapshot, session })
    } catch (error) {
      return {
        errorMessage: errorUtil.resolveMessage(error),
        interruptCalls: sessionsClientState.interruptCalls,
        storedSessionIds: [],
      }
    }

    return { interruptCalls: sessionsClientState.interruptCalls, storedSessionIds }
  },
}
