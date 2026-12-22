import { type ReactElement, memo } from 'react'

import { useSessionFinishedPulse } from '#src/renderer/src/business/hook/use-session-finished-pulse'
import { sessionPresentationService } from '#src/renderer/src/business/service/session-presentation-service'
import { SessionsProviderIcon } from '#src/renderer/src/ui-component/sessions/provider-icon'
import { SessionsSessionFinishedPulse } from '#src/renderer/src/ui-component/sessions/session-finished-pulse'
import { SessionsSessionFocusButton } from '#src/renderer/src/ui-component/sessions/session-focus-button'
import { SessionsSessionOriginIcon } from '#src/renderer/src/ui-component/sessions/session-origin-icon'
import { SessionsSessionRefreshButton } from '#src/renderer/src/ui-component/sessions/session-refresh-button'
import { SessionsSessionStack } from '#src/renderer/src/ui-component/sessions/session-stack'
import { SessionsSubagentsSection } from '#src/renderer/src/ui-component/sessions/session-subagents-section'
import { SessionsSessionTranscriptChips } from '#src/renderer/src/ui-component/sessions/session-transcript-chips'
import { SessionsSessionWaitingPulse } from '#src/renderer/src/ui-component/sessions/session-waiting-pulse'
import { SessionStatusMapper } from '#src/shared/business/enum/session-status-mapper-enum'
import { type SessionInfo } from '#src/shared/business/model/session-model'

const resolveBoxClassName = (params: {
  isFinished: boolean
  isRemote: boolean
  status: SessionStatusMapper
}): string => {
  const { isFinished, isRemote, status } = params
  const classNames = ['dashboard-session-box', `is-${status}`]

  if (isFinished) {
    classNames.push('is-finished')
  }

  if (isRemote) {
    classNames.push('is-remote')
  }

  return classNames.join(' ')
}

const resolveFocusButtonLabel = (params: { session: SessionInfo; title: string }): string => {
  const { session, title } = params
  if (session.hostId !== undefined) {
    return `Focus tmux-companion for ${title}`
  }

  return `Focus terminal for ${title}`
}

const resolveRefreshButtonLabel = (params: { title: string }): string => {
  const { title } = params

  return `Refresh ${title}`
}

export const DashboardSessionBox = memo(
  (props: {
    finishedAtMs?: number
    isRefreshing: boolean
    isSubagentsExpanded: boolean
    onFocus: (session: SessionInfo) => void
    onRefresh: (session: SessionInfo) => void
    onToggleSubagents: (session: SessionInfo) => void
    pulseMs: number
    session: SessionInfo
  }): ReactElement => {
    const { finishedAtMs, isRefreshing, isSubagentsExpanded, onFocus, onRefresh, onToggleSubagents, pulseMs, session } =
      props
    const subagents = session.subagents ?? []
    const isPulsing = useSessionFinishedPulse({ finishedAtMs, pulseMs })
    const sessionTitle = sessionPresentationService.resolveSessionTitle({ session })
    const sessionTitleParts = sessionPresentationService.resolveSessionTitleParts({ title: sessionTitle })
    const statusPresentation = sessionPresentationService.resolveStatusPresentation({ status: session.status })

    return (
      <SessionsSessionStack
        isExpanded={isSubagentsExpanded}
        onToggle={() => {
          onToggleSubagents(session)
        }}
        session={session}
      >
        <article
          className={resolveBoxClassName({
            isFinished: isPulsing,
            isRemote: session.hostId !== undefined,
            status: session.status,
          })}
          title={session.cwd}
        >
          <SessionsSessionFinishedPulse finishedAtMs={finishedAtMs} isPulsing={isPulsing} pulseMs={pulseMs} />
          <SessionsSessionWaitingPulse isWaiting={session.status === SessionStatusMapper.WAITING} />
          <header className="dashboard-session-box-header">
            <div className="dashboard-session-box-heading">
              <span className="dashboard-session-box-origin">
                <SessionsSessionOriginIcon isRemote={session.hostId !== undefined} />
              </span>
              <span className={`session-card-meta session-provider-chip is-${session.provider}`}>
                <SessionsProviderIcon provider={session.provider} size={14} />
                {sessionPresentationService.resolveProviderLabel({ provider: session.provider })}
              </span>
              {session.hostId !== undefined && session.hostLabel !== undefined && (
                <span className="dashboard-session-box-host" title={session.hostLabel}>
                  {session.hostLabel}
                </span>
              )}
            </div>
            <div className="dashboard-session-box-header-actions">
              <span className={statusPresentation.badgeClassName}>
                <span className={statusPresentation.dotClassName} />
                {statusPresentation.label}
              </span>
              <SessionsSessionRefreshButton
                isRefreshing={isRefreshing}
                label={resolveRefreshButtonLabel({ title: sessionTitle })}
                onClick={() => {
                  onRefresh(session)
                }}
              />
              {(session.pid !== undefined || session.hostId !== undefined || session.cwd !== '') && (
                <SessionsSessionFocusButton
                  label={resolveFocusButtonLabel({ session, title: sessionTitle })}
                  onClick={() => {
                    onFocus(session)
                  }}
                />
              )}
            </div>
          </header>
          <h2 className="dashboard-session-box-title">
            {sessionTitleParts.name}
            {sessionTitleParts.suffix !== undefined && (
              <span className="dashboard-session-box-title-suffix"> ({sessionTitleParts.suffix})</span>
            )}
          </h2>
          {session.transcript !== undefined && <SessionsSessionTranscriptChips transcript={session.transcript} />}
          {subagents.length > 0 && (
            <SessionsSubagentsSection
              isExpanded={isSubagentsExpanded}
              onToggle={() => {
                onToggleSubagents(session)
              }}
              ownStatus={session.ownStatus}
              subagents={subagents}
            />
          )}
        </article>
      </SessionsSessionStack>
    )
  },
)
