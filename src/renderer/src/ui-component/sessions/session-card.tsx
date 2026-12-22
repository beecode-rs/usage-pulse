import { type ReactElement, memo } from 'react'

import { useSessionFinishedPulse } from '#src/renderer/src/business/hook/use-session-finished-pulse'
import { sessionPresentationService } from '#src/renderer/src/business/service/session-presentation-service'
import { ServerIcon } from '#src/renderer/src/ui-component/icon/server-icon'
import { SessionsProviderIcon } from '#src/renderer/src/ui-component/sessions/provider-icon'
import { SessionsSessionExpandButton } from '#src/renderer/src/ui-component/sessions/session-expand-button'
import { SessionsSessionFinishedPulse } from '#src/renderer/src/ui-component/sessions/session-finished-pulse'
import { SessionsSessionFocusButton } from '#src/renderer/src/ui-component/sessions/session-focus-button'
import { SessionsSessionOriginIcon } from '#src/renderer/src/ui-component/sessions/session-origin-icon'
import { SessionsSessionRefreshButton } from '#src/renderer/src/ui-component/sessions/session-refresh-button'
import { SessionsSessionStack } from '#src/renderer/src/ui-component/sessions/session-stack'
import { SessionsSubagentsSection } from '#src/renderer/src/ui-component/sessions/session-subagents-section'
import { SessionsSessionTranscriptChips } from '#src/renderer/src/ui-component/sessions/session-transcript-chips'
import { SessionsSessionUptimeLabel } from '#src/renderer/src/ui-component/sessions/session-uptime-label'
import { SessionsSessionWaitingPulse } from '#src/renderer/src/ui-component/sessions/session-waiting-pulse'
import { constant } from '#src/renderer/src/util/constant'
import { SessionKindMapper } from '#src/shared/business/enum/session-kind-mapper-enum'
import { SessionStatusMapper } from '#src/shared/business/enum/session-status-mapper-enum'
import { type SessionInfo, type SessionTranscriptStats } from '#src/shared/business/model/session-model'

const resolveCardClassName = (params: {
  isFinished: boolean
  isRemote: boolean
  status: SessionStatusMapper
}): string => {
  const { isFinished, isRemote, status } = params
  const classNames = ['session-card', `is-${status}`]

  if (isFinished) {
    classNames.push('is-finished')
  }

  if (isRemote) {
    classNames.push('is-remote')
  }

  return classNames.join(' ')
}

const resolveKindLabel = (kind: string): string => {
  switch (kind) {
    case SessionKindMapper.BACKGROUND: {
      return 'Background'
    }

    case SessionKindMapper.INTERACTIVE: {
      return 'Interactive'
    }

    case SessionKindMapper.SUBAGENT: {
      return 'Subagent'
    }

    default: {
      return kind
    }
  }
}

const resolveLastPromptPreview = (lastPrompt: string): string => {
  const collapsedPrompt = lastPrompt.replace(constant.regex.whitespaceCollapseRegex, ' ').trim()

  if (collapsedPrompt.length <= constant.sessionCard.lastPromptMaxLength) {
    return collapsedPrompt
  }

  return `${collapsedPrompt.slice(0, constant.sessionCard.lastPromptMaxLength)}…`
}

const resolveExpandButtonLabel = (params: { isExpanded: boolean; title: string }): string => {
  const { isExpanded, title } = params
  if (isExpanded) {
    return `Collapse details for ${title}`
  }

  return `Expand details for ${title}`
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

const renderTranscriptStat = (params: { label: string; value: string; valueTitle: string }): ReactElement => {
  const { label, value, valueTitle } = params

  return (
    <div className="session-transcript-stat">
      <span className="session-transcript-stat-label">{label}</span>
      <span className="session-transcript-stat-value" title={valueTitle}>
        {value}
      </span>
    </div>
  )
}

const renderTranscriptDetails = (params: {
  session: SessionInfo
  transcript: SessionTranscriptStats
}): ReactElement => {
  const { session, transcript } = params

  return (
    <div className="session-transcript">
      <div className="session-transcript-stats">
        {transcript.contextSizeTokens !== undefined &&
          renderTranscriptStat({
            label: 'Context',
            value: sessionPresentationService.resolveTokenCountLabel({ count: transcript.contextSizeTokens }),
            valueTitle: String(transcript.contextSizeTokens),
          })}
        {renderTranscriptStat({
          label: 'Input tokens',
          value: sessionPresentationService.resolveTokenCountLabel({ count: transcript.inputTokens }),
          valueTitle: String(transcript.inputTokens),
        })}
        {renderTranscriptStat({
          label: 'Output tokens',
          value: sessionPresentationService.resolveTokenCountLabel({ count: transcript.outputTokens }),
          valueTitle: String(transcript.outputTokens),
        })}
        {renderTranscriptStat({
          label: 'Cache read tokens',
          value: sessionPresentationService.resolveTokenCountLabel({ count: transcript.cacheReadTokens }),
          valueTitle: String(transcript.cacheReadTokens),
        })}
        {renderTranscriptStat({
          label: 'Cache creation tokens',
          value: sessionPresentationService.resolveTokenCountLabel({ count: transcript.cacheCreationTokens }),
          valueTitle: String(transcript.cacheCreationTokens),
        })}
        {renderTranscriptStat({
          label: 'Thinking tokens',
          value: sessionPresentationService.resolveTokenCountLabel({ count: transcript.thinkingTokens }),
          valueTitle: String(transcript.thinkingTokens),
        })}
        {renderTranscriptStat({
          label: 'Turns',
          value: String(transcript.userTurnsCount),
          valueTitle: 'Non-meta user turns recorded in the transcript',
        })}
      </div>
      {transcript.lastPrompt !== '' && (
        <p className="session-transcript-prompt" title={transcript.lastPrompt}>
          {resolveLastPromptPreview(transcript.lastPrompt)}
        </p>
      )}
      <div className="session-transcript-identifiers">
        {transcript.version !== '' && <span>version {transcript.version}</span>}
        <span className="session-transcript-session-id" title={session.sessionId}>
          {session.sessionId}
        </span>
      </div>
    </div>
  )
}

export const SessionsSessionCard = memo(
  (props: {
    finishedAtMs?: number
    isExpanded: boolean
    isRefreshing: boolean
    isSubagentsExpanded: boolean
    onFocus: (session: SessionInfo) => void
    onRefresh: (session: SessionInfo) => void
    onToggle: (session: SessionInfo) => void
    onToggleSubagents: (session: SessionInfo) => void
    pulseMs: number
    session: SessionInfo
  }): ReactElement => {
    const {
      finishedAtMs,
      isExpanded,
      isRefreshing,
      isSubagentsExpanded,
      onFocus,
      onRefresh,
      onToggle,
      onToggleSubagents,
      pulseMs,
      session,
    } = props
    const subagents = session.subagents ?? []
    const transcript = session.transcript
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
          className={resolveCardClassName({
            isFinished: isPulsing,
            isRemote: session.hostId !== undefined,
            status: session.status,
          })}
          title={session.cwd}
        >
          <SessionsSessionFinishedPulse finishedAtMs={finishedAtMs} isPulsing={isPulsing} pulseMs={pulseMs} />
          <SessionsSessionWaitingPulse isWaiting={session.status === SessionStatusMapper.WAITING} />
          <header className="session-card-header">
            <div className="session-card-heading">
              <span className="session-card-origin">
                <SessionsSessionOriginIcon isRemote={session.hostId !== undefined} />
              </span>
              <h2 className="session-card-title">
                {sessionTitleParts.name}
                {sessionTitleParts.suffix !== undefined && (
                  <span className="session-card-title-suffix"> ({sessionTitleParts.suffix})</span>
                )}
              </h2>
            </div>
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
            {transcript !== undefined && (
              <SessionsSessionExpandButton
                isExpanded={isExpanded}
                label={resolveExpandButtonLabel({ isExpanded, title: sessionTitle })}
                onClick={() => {
                  onToggle(session)
                }}
              />
            )}
          </header>
          <p className="session-card-project" title={session.cwd}>
            {sessionPresentationService.resolveProjectLabel({ cwd: session.cwd })}
          </p>
          {transcript !== undefined && <SessionsSessionTranscriptChips transcript={transcript} />}
          {isExpanded && transcript !== undefined && renderTranscriptDetails({ session, transcript })}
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
          <footer className="session-card-footer">
            <span className={`session-card-meta session-provider-chip is-${session.provider}`}>
              <SessionsProviderIcon provider={session.provider} size={14} />
              {sessionPresentationService.resolveProviderLabel({ provider: session.provider })}
            </span>
            {session.hostId !== undefined && (
              <span className="session-card-meta session-host-chip">
                <ServerIcon size={12} />
                {session.hostLabel}
              </span>
            )}
            {session.kind !== '' && <span className="session-card-meta">{resolveKindLabel(session.kind)}</span>}
            {session.pid !== undefined && <span className="session-card-meta">pid {String(session.pid)}</span>}
            <SessionsSessionUptimeLabel startedAt={session.startedAt} />
          </footer>
        </article>
      </SessionsSessionStack>
    )
  },
)
