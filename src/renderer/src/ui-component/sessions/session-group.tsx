import { type ReactElement } from 'react'

import { ChevronIcon } from '#src/renderer/src/ui-component/icon/chevron-icon'
import { ServerIcon } from '#src/renderer/src/ui-component/icon/server-icon'
import { type SessionStatusMapper } from '#src/shared/business/enum/session-status-mapper-enum'

export const SessionsSessionGroup = (props: {
  children: ReactElement
  hostLabel?: string
  isExpanded: boolean
  onToggle: () => void
  path?: string
  status: SessionStatusMapper
  summaryLabel: string
  title: string
}): ReactElement => {
  const { children, hostLabel, isExpanded, onToggle, path, status, summaryLabel, title } = props
  const expandedClassNames = ['is-expanded'].filter(() => {
    return isExpanded
  })

  return (
    <section className={['session-group', ...expandedClassNames].join(' ')}>
      <button
        aria-expanded={isExpanded}
        className={['session-group-toggle', `is-${status}`, ...expandedClassNames].join(' ')}
        onClick={onToggle}
        title={path}
        type="button"
      >
        <span className="session-group-toggle-chevron">
          <ChevronIcon />
        </span>
        <span className={`session-status-dot is-${status}`} />
        <span className="session-group-title">{title}</span>
        {hostLabel !== undefined && (
          <span className="session-card-meta session-host-chip">
            <ServerIcon size={12} />
            {hostLabel}
          </span>
        )}
        {path !== undefined && <span className="session-group-path">{path}</span>}
        <span className="session-group-summary">{summaryLabel}</span>
      </button>
      <div className="session-group-grid">{children}</div>
    </section>
  )
}
