// Harness for the incremental parse seam of ClaudeTranscriptParserService:
// createParseState, applyLine and resolveStats. The parse state carries a
// Set of seen message ids, which a yaml term cannot express, so the terms
// drive these scenario functions instead: every scenario folds applyLine over
// the given lines starting from createParseState and resolves the stats, and
// one scenario compares that fold against parseStats of the same content.

import { ObjectUtil } from '@beecode/msh-util'

import { ClaudeTranscriptParserService } from '#src/main/lib/claude-transcript-parser/service'
import { type SessionTranscriptStats } from '#src/shared/business/model/session-model'

const foldLines = (params: { lines: string[] }): SessionTranscriptStats => {
  const { lines } = params
  const parser = new ClaudeTranscriptParserService()
  const finalState = lines.reduce((state, line) => {
    return parser.applyLine({ line, state })
  }, parser.createParseState())

  return parser.resolveStats({ state: finalState })
}

export const claudeTranscriptParserIncrementalContractHarness = {
  applyLinesFromInitialState(params: { lines: string[] }): SessionTranscriptStats {
    const { lines } = params

    return foldLines({ lines })
  },

  createParseStateResolvedStats(): SessionTranscriptStats {
    const parser = new ClaudeTranscriptParserService()

    return parser.resolveStats({ state: parser.createParseState() })
  },

  foldEqualsParseStats(params: { content: string }): {
    isFoldEqual: boolean
    parsedStats: SessionTranscriptStats
  } {
    const { content } = params
    const parser = new ClaudeTranscriptParserService()
    const parsedStats = parser.parseStats({ content })
    const foldedStats = foldLines({ lines: content.split('\n') })

    return {
      isFoldEqual: new ObjectUtil().deepEqual(parsedStats, foldedStats),
      parsedStats,
    }
  },
}
