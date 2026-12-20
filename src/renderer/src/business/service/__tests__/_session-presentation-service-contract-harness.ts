// Contract harness for the sessionPresentationService helpers behind the
// stacked session card. The msh-test-contractor result matcher compares
// results through JSON.stringify, and a Set serializes to {}, so the two
// helpers that take and return Set values (resolveRetainedSubagentKeys,
// resolveToggledSessionKey) cannot be addressed on the service directly. This
// harness receives the key collections as plain arrays, builds the input Set,
// calls the real service, and projects the outcome into comparable values:
// the sorted result keys, whether the returned Set is the same object as the
// input Set (a new Set is expected), and the sorted input keys after the call
// (which proves the input Set was not mutated). The other value helpers return
// plain values, so the harness re-exposes them as direct references to the
// service's own functions and their contract terms exercise the service
// itself without any wrapping.

import { sessionPresentationService } from '#src/renderer/src/business/service/session-presentation-service'
import { type SessionSnapshot } from '#src/shared/business/model/session-model'

type SessionKeySetProjection = {
  inputKeysAfterCall: string[]
  isSameObjectAsInput: boolean
  resultKeys: string[]
}

const resolveSortedKeys = (params: { keys: Set<string> }): string[] => {
  const { keys } = params

  return [...keys].sort()
}

export const sessionPresentationServiceContractHarness = {
  resolveInactivityLabel: sessionPresentationService.resolveInactivityLabel,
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
}
