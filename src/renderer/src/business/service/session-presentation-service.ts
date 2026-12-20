import { typeUtil } from '@beecode/msh-util'

import { constant } from '#src/renderer/src/util/constant'
import { dateUtil } from '#src/renderer/src/util/date-util'
import { SessionProviderMapper } from '#src/shared/business/enum/session-provider-mapper-enum'
import { SessionStatusMapper } from '#src/shared/business/enum/session-status-mapper-enum'
import {
  type SessionInfo,
  type SessionSnapshot,
  type SessionSubagentInfo,
} from '#src/shared/business/model/session-model'
import { SessionStuckService } from '#src/shared/business/service/session-stuck-service'

export const sessionPresentationService = {
  resolveInactivityLabel: (params: { nowMs: number; session: SessionInfo }): string => {
    const { nowMs, session } = params
    const inactivityMs = new SessionStuckService().resolveInactivityMs({ nowMs, session })

    return dateUtil.formatDuration(inactivityMs ?? 0)
  },

  resolveLastActivityLabel: (params: { lastActivityAt: number; nowMs: number }): string => {
    const { lastActivityAt, nowMs } = params

    return `active ${dateUtil.formatDuration(nowMs - lastActivityAt)} ago`
  },

  resolveModelLabel: (params: { model: string }): string => {
    const { model } = params

    return model.replace(constant.regex.modelDateSuffixRegex, '')
  },

  resolveProjectLabel: (params: { cwd: string }): string => {
    const { cwd } = params
    const segments = cwd.split('/').filter((segment) => {
      return segment !== ''
    })
    const lastSegment = segments.at(-1)

    if (lastSegment === undefined) {
      return cwd
    }

    return lastSegment
  },

  resolveProviderLabel: (params: { provider: SessionProviderMapper }): string => {
    const { provider } = params
    switch (provider) {
      case SessionProviderMapper.CLAUDE_CODE: {
        return 'Claude Code'
      }

      case SessionProviderMapper.OPENCODE: {
        return 'OpenCode'
      }

      default: {
        throw typeUtil.exhaustiveError('unsupported session provider [provider]', provider)
      }
    }
  },

  resolveRetainedSubagentKeys: (params: {
    expandedSubagentSessionKeys: Set<string>
    snapshot: SessionSnapshot
  }): Set<string> => {
    const { expandedSubagentSessionKeys, snapshot } = params
    const stackedSessionKeys = new Set(
      snapshot.sessions
        .filter((session) => {
          return (session.subagents ?? []).length > 0
        })
        .map((session) => {
          return sessionPresentationService.resolveSessionKey({ session })
        }),
    )

    return new Set(
      [...expandedSubagentSessionKeys].filter((sessionKey) => {
        return stackedSessionKeys.has(sessionKey)
      }),
    )
  },

  resolveSessionKey: (params: { session: SessionInfo }): string => {
    const { session } = params
    const hostId = session.hostId ?? 'local'

    if (session.pid === undefined) {
      return `${hostId}:${session.provider}:${session.sessionId}:x`
    }

    return `${hostId}:${session.provider}:${session.sessionId}:${String(session.pid)}`
  },

  resolveSessionTitle: (params: { session: SessionInfo }): string => {
    const { session } = params
    if (session.name !== '') {
      return session.name
    }

    if (session.transcript?.aiTitle !== undefined && session.transcript.aiTitle !== '') {
      return session.transcript.aiTitle
    }

    if (session.cwd !== '') {
      return sessionPresentationService.resolveProjectLabel({ cwd: session.cwd })
    }

    return 'Unnamed session'
  },

  resolveSessionTitleParts: (params: { title: string }): { name: string; suffix: string | undefined } => {
    const { title } = params
    const titleMatch = constant.regex.titleHyphenSplitRegex.exec(title)
    const name = titleMatch?.[1]
    const suffix = titleMatch?.[2]

    if (name === undefined || suffix === undefined) {
      return { name: title, suffix: undefined }
    }

    return { name, suffix }
  },

  resolveStatusPresentation: (params: {
    status: SessionStatusMapper
  }): { badgeClassName: string; dotClassName: string; label: string } => {
    const { status } = params
    switch (status) {
      case SessionStatusMapper.BUSY: {
        return {
          badgeClassName: 'session-status is-busy',
          dotClassName: 'session-status-dot is-busy',
          label: 'Working',
        }
      }

      case SessionStatusMapper.IDLE: {
        return { badgeClassName: 'session-status is-idle', dotClassName: 'session-status-dot is-idle', label: 'Idle' }
      }

      case SessionStatusMapper.UNKNOWN: {
        return {
          badgeClassName: 'session-status is-unknown',
          dotClassName: 'session-status-dot is-unknown',
          label: 'Unknown',
        }
      }

      case SessionStatusMapper.WAITING: {
        return {
          badgeClassName: 'session-status is-waiting',
          dotClassName: 'session-status-dot is-waiting',
          label: 'Waiting for input',
        }
      }

      default: {
        throw typeUtil.exhaustiveError('unsupported session status [status]', status)
      }
    }
  },

  resolveSubagentCountLabel: (params: { subagents: SessionSubagentInfo[] }): string => {
    const { subagents } = params
    const waitingCount = subagents.filter((subagent) => {
      return subagent.status === SessionStatusMapper.WAITING
    }).length

    if (subagents.length === 1) {
      if (waitingCount > 0) {
        return `1 active subagent · ${String(waitingCount)} waiting`
      }

      return '1 active subagent'
    }

    if (waitingCount > 0) {
      return `${String(subagents.length)} active subagents · ${String(waitingCount)} waiting`
    }

    return `${String(subagents.length)} active subagents`
  },

  resolveSubagentsStatus: (params: { subagents: SessionSubagentInfo[] }): SessionStatusMapper => {
    const { subagents } = params
    const hasWaitingSubagent = subagents.some((subagent) => {
      return subagent.status === SessionStatusMapper.WAITING
    })

    if (hasWaitingSubagent) {
      return SessionStatusMapper.WAITING
    }

    return SessionStatusMapper.BUSY
  },

  resolveSubagentTitle: (params: { subagent: SessionSubagentInfo }): string => {
    const { subagent } = params
    const name = subagent.name.trim()
    const agent = subagent.agent.trim()

    if (name !== '') {
      return name
    }

    if (agent !== '') {
      return agent
    }

    return 'Background subagent'
  },

  resolveToggledSessionKey: (params: { key: string; keys: Set<string> }): Set<string> => {
    const { key, keys } = params

    if (keys.has(key)) {
      return new Set(
        [...keys].filter((candidateKey) => {
          return candidateKey !== key
        }),
      )
    }

    return new Set([...keys, key])
  },

  resolveTokenCountLabel: (params: { count: number }): string => {
    const { count } = params
    if (count < 1000) {
      return String(count)
    }

    if (count < 100_000) {
      return `${String(Math.round(count / 100) / 10)}k`
    }

    if (count < 1_000_000) {
      return `${String(Math.round(count / 1000))}k`
    }

    return `${String(Math.round(count / 100_000) / 10)}M`
  },

  resolveTotalSubagentCount: (params: { sessions: SessionInfo[] }): number => {
    const { sessions } = params

    return sessions.reduce<number>((total, session) => {
      return total + (session.subagents ?? []).length
    }, 0)
  },

  resolveUptimeLabel: (params: { nowMs: number; startedAt: number }): string => {
    const { nowMs, startedAt } = params

    return `up ${dateUtil.formatDuration(nowMs - startedAt)}`
  },
}
