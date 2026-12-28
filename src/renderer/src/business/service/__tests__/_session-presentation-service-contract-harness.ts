// Contract harness for the sessionPresentationService helpers behind the
// stacked session card and the folder groups of the sessions page. The
// msh-test-contractor result matcher compares results through JSON.stringify,
// and a Set serializes to {}, so the helpers that take and return Set values
// (resolveRetainedGroupKeys, resolveRetainedSubagentKeys,
// resolveToggledSessionKey) cannot be addressed on the service directly. This
// harness receives the key collections as plain arrays, builds the input Set,
// calls the real service, and projects the outcome into comparable values:
// the sorted result keys, whether the returned Set is the same object as the
// input Set (a new Set is expected), and the sorted input keys after the call
// (which proves the input Set was not mutated). The value helpers return plain
// values, so the harness re-exposes them as direct references to the service's
// own functions and their contract terms exercise the service itself without
// any wrapping. A result alone cannot show that an input array was left alone,
// so resolveDashboardLayoutInput, resolveSessionLayoutInput and
// resolveVisibleGroupSessionsInput call the real service and report the input
// order after the call.

import {
  type SessionGroup,
  sessionPresentationService,
} from '#src/renderer/src/business/service/session-presentation-service'
import { type SessionInfo, type SessionSnapshot } from '#src/shared/business/model/session-model'

type SessionKeySetProjection = {
  inputKeysAfterCall: string[]
  isSameObjectAsInput: boolean
  resultKeys: string[]
}

const resolveSortedKeys = (params: { keys: Set<string> }): string[] => {
  const { keys } = params

  return [...keys].sort()
}

const resolveSessionIds = (params: { sessions: SessionInfo[] }): string[] => {
  const { sessions } = params

  return sessions.map((session) => {
    return session.sessionId
  })
}

export const sessionPresentationServiceContractHarness = {
  resolveDashboardIdleGroupSummary: sessionPresentationService.resolveDashboardIdleGroupSummary,
  resolveDashboardLayout: sessionPresentationService.resolveDashboardLayout,
  resolveDashboardLayoutInput: (params: {
    idleGroupAfterMs: number
    nowMs: number
    sessions: SessionInfo[]
  }): { inputSessionIdsAfterCall: string[] } => {
    const { idleGroupAfterMs, nowMs, sessions } = params
    sessionPresentationService.resolveDashboardLayout({ idleGroupAfterMs, nowMs, sessions })

    return { inputSessionIdsAfterCall: resolveSessionIds({ sessions }) }
  },
  resolveInactivityLabel: sessionPresentationService.resolveInactivityLabel,
  resolveIsSessionActive: sessionPresentationService.resolveIsSessionActive,
  resolveRetainedGroupKeys: (params: {
    expandedGroupKeys: string[]
    snapshot: SessionSnapshot
  }): SessionKeySetProjection => {
    const { expandedGroupKeys, snapshot } = params
    const inputSet = new Set(expandedGroupKeys)
    const result = sessionPresentationService.resolveRetainedGroupKeys({ expandedGroupKeys: inputSet, snapshot })

    return {
      inputKeysAfterCall: resolveSortedKeys({ keys: inputSet }),
      isSameObjectAsInput: result === inputSet,
      resultKeys: resolveSortedKeys({ keys: result }),
    }
  },
  resolveRetainedSubagentKeys: (params: {
    expandedSubagentSessionKeys: string[]
    snapshot: SessionSnapshot
  }): SessionKeySetProjection => {
    const { expandedSubagentSessionKeys, snapshot } = params
    const inputSet = new Set(expandedSubagentSessionKeys)
    const result = sessionPresentationService.resolveRetainedSubagentKeys({
      expandedSubagentSessionKeys: inputSet,
      snapshot,
    })

    return {
      inputKeysAfterCall: resolveSortedKeys({ keys: inputSet }),
      isSameObjectAsInput: result === inputSet,
      resultKeys: resolveSortedKeys({ keys: result }),
    }
  },
  resolveSessionActivityAt: sessionPresentationService.resolveSessionActivityAt,
  resolveSessionGroupKey: sessionPresentationService.resolveSessionGroupKey,
  resolveSessionGroupSummary: sessionPresentationService.resolveSessionGroupSummary,
  resolveSessionLayout: sessionPresentationService.resolveSessionLayout,
  resolveSessionLayoutInput: (params: { sessions: SessionInfo[] }): { inputSessionIdsAfterCall: string[] } => {
    const { sessions } = params
    sessionPresentationService.resolveSessionLayout({ sessions })

    return { inputSessionIdsAfterCall: resolveSessionIds({ sessions }) }
  },
  resolveSessionsStatus: sessionPresentationService.resolveSessionsStatus,
  resolveSessionsWord: sessionPresentationService.resolveSessionsWord,
  resolveStatusCounts: sessionPresentationService.resolveStatusCounts,
  resolveSubagentCountLabel: sessionPresentationService.resolveSubagentCountLabel,
  resolveSubagentsStatus: sessionPresentationService.resolveSubagentsStatus,
  resolveSubagentTitle: sessionPresentationService.resolveSubagentTitle,
  resolveToggledSessionKey: (params: { key: string; keys: string[] }): SessionKeySetProjection => {
    const { key, keys } = params
    const inputSet = new Set(keys)
    const result = sessionPresentationService.resolveToggledSessionKey({ key, keys: inputSet })

    return {
      inputKeysAfterCall: resolveSortedKeys({ keys: inputSet }),
      isSameObjectAsInput: result === inputSet,
      resultKeys: resolveSortedKeys({ keys: result }),
    }
  },
  resolveTotalSubagentCount: sessionPresentationService.resolveTotalSubagentCount,
  resolveUptimeLabel: sessionPresentationService.resolveUptimeLabel,
  resolveVisibleGroupSessions: sessionPresentationService.resolveVisibleGroupSessions,
  resolveVisibleGroupSessionsInput: (params: {
    group: SessionGroup
    isExpanded: boolean
  }): { inputSessionIdsAfterCall: string[]; isSameArrayAsInput: boolean } => {
    const { group, isExpanded } = params
    const result = sessionPresentationService.resolveVisibleGroupSessions({ group, isExpanded })

    return {
      inputSessionIdsAfterCall: resolveSessionIds({ sessions: group.sessions }),
      isSameArrayAsInput: result === group.sessions,
    }
  },
}
