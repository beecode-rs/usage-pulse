import { type ReactElement, memo } from 'react'

import { useTickingNowMs } from '#src/renderer/src/business/hook/use-ticking-now-ms'
import { sessionPresentationService } from '#src/renderer/src/business/service/session-presentation-service'
import { constant } from '#src/renderer/src/util/constant'

export const SessionsSessionUptimeLabel = memo((props: { startedAt: number }): ReactElement => {
  const { startedAt } = props
  const nowMs = useTickingNowMs({ tickIntervalMs: constant.ui.nowTickIntervalMs })

  return (
    <span className="session-card-meta">{sessionPresentationService.resolveUptimeLabel({ nowMs, startedAt })}</span>
  )
})
