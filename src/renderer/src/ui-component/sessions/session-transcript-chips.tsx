import { type ReactElement } from 'react'

import { useTickingNowMs } from '#src/renderer/src/business/hook/use-ticking-now-ms'
import { sessionPresentationService } from '#src/renderer/src/business/service/session-presentation-service'
import { constant } from '#src/renderer/src/util/constant'
import type { SessionTranscriptStats } from '#src/shared/business/model/session-model'

export const SessionsSessionTranscriptChips = (props: { transcript: SessionTranscriptStats }): ReactElement => {
  const { transcript } = props
  const nowMs = useTickingNowMs({ tickIntervalMs: constant.ui.nowTickIntervalMs })

  return (
    <div className="session-card-chips">
      {transcript.contextSizeTokens !== undefined && (
        <span className="session-chip" title={`${String(transcript.contextSizeTokens)} context tokens`}>
          ctx {sessionPresentationService.resolveTokenCountLabel({ count: transcript.contextSizeTokens })}
        </span>
      )}
      {transcript.model !== '' && (
        <span className="session-chip" title={transcript.model}>
          {sessionPresentationService.resolveModelLabel({ model: transcript.model })}
        </span>
      )}
      {transcript.gitBranch !== '' && (
        <span className="session-chip" title={transcript.gitBranch}>
          {transcript.gitBranch}
        </span>
      )}
      {transcript.lastActivityAt !== undefined && (
        <span className="session-chip" title="Time of the last transcript entry">
          {sessionPresentationService.resolveLastActivityLabel({
            lastActivityAt: transcript.lastActivityAt,
            nowMs,
          })}
        </span>
      )}
    </div>
  )
}
