import { type ReactElement } from 'react'

import { useTickingNowMs } from '#src/renderer/src/business/hook/use-ticking-now-ms'
import { sessionPresentationService } from '#src/renderer/src/business/service/session-presentation-service'
import { ChevronIcon } from '#src/renderer/src/ui-component/icon/chevron-icon'
import { LayersIcon } from '#src/renderer/src/ui-component/icon/layers-icon'
import { constant } from '#src/renderer/src/util/constant'
import { SessionStatusMapper } from '#src/shared/business/enum/session-status-mapper-enum'
import { type SessionSubagentInfo } from '#src/shared/business/model/session-model'

const resolveToggleClassName = (params: { isExpanded: boolean; status: SessionStatusMapper }): string => {
  const { isExpanded, status } = params
  const classNames = ['session-subagents-toggle']

  if (status === SessionStatusMapper.WAITING) {
    classNames.push('is-waiting')
  }

  if (isExpanded) {
    classNames.push('is-expanded')
  }

  return classNames.join(' ')
}

const renderSubagentRow = (params: { nowMs: number; subagent: SessionSubagentInfo }): ReactElement => {
  const { nowMs, subagent } = params
  const title = sessionPresentationService.resolveSubagentTitle({ subagent })
  const isAgentChipVisible = subagent.name.trim() !== '' && subagent.agent.trim() !== ''

  return (
    <li className="session-subagent" key={subagent.sessionId}>
      <div className="session-subagent-heading">
        <span className={`session-status-dot is-${subagent.status}`} />
        {subagent.status === SessionStatusMapper.WAITING && (
          <span className="session-subagent-status-pill">Waiting</span>
        )}
        <span className="session-subagent-title" title={title}>
          {title}
        </span>
      </div>
      <div className="session-subagent-meta">
        {isAgentChipVisible && <span className="session-chip">{subagent.agent}</span>}
        {subagent.model !== '' && (
          <span className="session-chip" title={subagent.model}>
            {sessionPresentationService.resolveModelLabel({ model: subagent.model })}
          </span>
        )}
        <span>{sessionPresentationService.resolveUptimeLabel({ nowMs, startedAt: subagent.startedAt })}</span>
      </div>
    </li>
  )
}

export const SessionsSubagentsSection = (props: {
  isExpanded: boolean
  onToggle: () => void
  ownStatus: SessionStatusMapper | undefined
  subagents: SessionSubagentInfo[]
}): ReactElement => {
  const { isExpanded, onToggle, ownStatus, subagents } = props
  const nowMs = useTickingNowMs({ tickIntervalMs: constant.ui.nowTickIntervalMs })
  const subagentsStatus = sessionPresentationService.resolveSubagentsStatus({ subagents })
  const countLabel = sessionPresentationService.resolveSubagentCountLabel({ subagents })

  return (
    <>
      <button
        aria-expanded={isExpanded}
        className={resolveToggleClassName({ isExpanded, status: subagentsStatus })}
        onClick={onToggle}
        type="button"
      >
        <LayersIcon />
        <span className={`session-status-dot is-${subagentsStatus}`} />
        <span className="session-subagents-count">{countLabel}</span>
        <span className="session-subagents-toggle-chevron">
          <ChevronIcon />
        </span>
      </button>
      {isExpanded && (
        <div className="session-subagents-list">
          {ownStatus === SessionStatusMapper.IDLE && (
            <p className="session-subagents-note">Main session idle, waiting on subagents</p>
          )}
          <ul>
            {subagents.map((subagent) => {
              return renderSubagentRow({ nowMs, subagent })
            })}
          </ul>
        </div>
      )}
    </>
  )
}
