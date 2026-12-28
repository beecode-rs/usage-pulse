import { sortedJsonUtil } from '#src/main/business/service/sessions/__tests__/_sorted-json-util'
import {
  type ClaudeSessionSubagentsRaw,
  SessionsClaudeSubagentParserService,
} from '#src/main/business/service/sessions/claude-subagent-parser-service'
import { type SessionStatusMapper } from '#src/shared/business/enum/session-status-mapper-enum'
import { type SessionInfo } from '#src/shared/business/model/session-model'

type ParseRemoteEnvelopeOutcome = {
  agentsStdout: string
  openCodePids: number[]
  rawBySessionIdJson: string
}

type ParseActiveSubagentsOutcome = {
  subagentsJson: string
}

type EnrichSessionOutcome = {
  sessionJson: string
}

export const sessionsClaudeSubagentParserServiceContractHarness = {
  enrichSession: (params: { raw?: ClaudeSessionSubagentsRaw; session: SessionInfo }): EnrichSessionOutcome => {
    const { raw, session } = params
    const enriched = new SessionsClaudeSubagentParserService().enrichSession({ raw, session })

    return {
      sessionJson: sortedJsonUtil.stringify({ value: enriched }),
    }
  },
  parseActiveSubagents: (params: {
    parentStartedAt: number
    parentStatus: SessionStatusMapper
    raw: ClaudeSessionSubagentsRaw
  }): ParseActiveSubagentsOutcome => {
    const { parentStartedAt, parentStatus, raw } = params
    const subagents = new SessionsClaudeSubagentParserService().parseActiveSubagents({
      parentStartedAt,
      parentStatus,
      raw,
    })

    return {
      subagentsJson: sortedJsonUtil.stringify({ value: subagents }),
    }
  },
  parseRemoteEnvelope: (params: { stdout: string }): ParseRemoteEnvelopeOutcome => {
    const { stdout } = params
    const envelope = new SessionsClaudeSubagentParserService().parseRemoteEnvelope({ stdout })
    const rawBySessionIdRecord = Object.fromEntries(envelope.rawBySessionId.entries())

    return {
      agentsStdout: envelope.agentsStdout,
      openCodePids: [...envelope.openCodePids],
      rawBySessionIdJson: sortedJsonUtil.stringify({ value: rawBySessionIdRecord }),
    }
  },
}
