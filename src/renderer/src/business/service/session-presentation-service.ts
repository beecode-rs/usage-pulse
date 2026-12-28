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

export type DashboardLayout = {
  idleGroupSessions: SessionInfo[]
  sessions: SessionInfo[]
}

export type SessionGroup = {
  cwd: string
  hostId?: string
  hostLabel?: string
  key: string
  sessions: SessionInfo[]
}

export type SessionLayoutItem = { group: SessionGroup; kind: 'group' } | { kind: 'session'; session: SessionInfo }

export const sessionPresentationService = {
  resolveDashboardIdleGroupSummary: (params: { count: number; idleGroupAfterMs: number }): string => {
    const { count, idleGroupAfterMs } = params
    const countLabel = `${String(count)} ${sessionPresentationService.resolveSessionsWord({ count })}`

    if (idleGroupAfterMs === 0) {
      return `${countLabel} · all inactive sessions`
    }

    return `${countLabel} · inactive for ${dateUtil.formatDuration(idleGroupAfterMs)} or more`
  },

  resolveDashboardLayout: (params: {
    idleGroupAfterMs: number
    nowMs: number
    sessions: SessionInfo[]
  }): DashboardLayout => {
    const { idleGroupAfterMs, nowMs, sessions } = params
    const sortedSessions = [...sessions].sort((first, second) => {
      return (
        sessionPresentationService.resolveSessionActivityAt({ session: second }) -
        sessionPresentationService.resolveSessionActivityAt({ session: first })
      )
    })
    const idleGroupSessions = sortedSessions.filter((session) => {
      return (
        !sessionPresentationService.resolveIsSessionActive({ session }) &&
        nowMs - sessionPresentationService.resolveSessionActivityAt({ session }) >= idleGroupAfterMs
      )
    })

    return {
      idleGroupSessions,
      sessions: sortedSessions.filter((session) => {
        return !idleGroupSessions.includes(session)
      }),
    }
  },

  resolveInactivityLabel: (params: { nowMs: number; session: SessionInfo }): string => {
    const { nowMs, session } = params
    const inactivityMs = new SessionStuckService().resolveInactivityMs({ nowMs, session })

    return dateUtil.formatDuration(inactivityMs ?? 0)
  },

  resolveIsSessionActive: (params: { session: SessionInfo }): boolean => {
    const { session } = params

    return session.status === SessionStatusMapper.BUSY || session.status === SessionStatusMapper.WAITING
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

  resolveRetainedGroupKeys: (params: { expandedGroupKeys: Set<string>; snapshot: SessionSnapshot }): Set<string> => {
    const { expandedGroupKeys, snapshot } = params
    const groupKeys = new Set(
      sessionPresentationService.resolveSessionLayout({ sessions: snapshot.sessions }).flatMap((item) => {
        if (item.kind === 'session') {
          return []
        }

        return [item.group.key]
      }),
    )

    return new Set(
      [...expandedGroupKeys].filter((groupKey) => {
        return groupKeys.has(groupKey)
      }),
    )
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

  resolveSessionActivityAt: (params: { session: SessionInfo }): number => {
    const { session } = params

    return session.transcript?.lastActivityAt ?? session.startedAt
  },

  resolveSessionGroupKey: (params: { session: SessionInfo }): string => {
    const { session } = params

    return `${session.hostId ?? 'local'}:${session.cwd}`
  },

  resolveSessionGroupSummary: (params: { hiddenCount: number; sessions: SessionInfo[] }): string => {
    const { hiddenCount, sessions } = params
    const { busy, idle, unknown, waiting } = sessionPresentationService.resolveStatusCounts({ sessions })
    const parts = [
      `${String(sessions.length)} ${sessionPresentationService.resolveSessionsWord({ count: sessions.length })}`,
      `${String(busy)} working`,
      `${String(waiting)} waiting`,
      `${String(idle)} idle`,
      ...(unknown > 0 ? [`${String(unknown)} unknown`] : []),
      ...(hiddenCount > 0 ? [`${String(hiddenCount)} hidden`] : []),
    ]

    return parts.join(' · ')
  },

  resolveSessionKey: (params: { session: SessionInfo }): string => {
    const { session } = params
    const hostId = session.hostId ?? 'local'

    if (session.pid === undefined) {
      return `${hostId}:${session.provider}:${session.sessionId}:x`
    }

    return `${hostId}:${session.provider}:${session.sessionId}:${String(session.pid)}`
  },

  resolveSessionLayout: (params: { sessions: SessionInfo[] }): SessionLayoutItem[] => {
    const { sessions } = params
    const items = sessions.flatMap<SessionLayoutItem>((session) => {
      if (session.cwd === '') {
        return [{ kind: 'session', session }]
      }

      const key = sessionPresentationService.resolveSessionGroupKey({ session })
      const members = sessions.filter((candidate) => {
        return sessionPresentationService.resolveSessionGroupKey({ session: candidate }) === key
      })

      if (members.length === 1) {
        return [{ kind: 'session', session }]
      }

      if (members[0] !== session) {
        return []
      }

      const sortedMembers = [...members].sort((first, second) => {
        return (
          Number(sessionPresentationService.resolveIsSessionActive({ session: second })) -
            Number(sessionPresentationService.resolveIsSessionActive({ session: first })) ||
          sessionPresentationService.resolveSessionActivityAt({ session: second }) -
            sessionPresentationService.resolveSessionActivityAt({ session: first })
        )
      })
      const { cwd, hostId, hostLabel } = session

      return [{ group: { cwd, hostId, hostLabel, key, sessions: sortedMembers }, kind: 'group' }]
    })

    return items
      .map((item) => {
        const itemSessions = item.kind === 'group' ? item.group.sessions : [item.session]
        const activityAt = Math.max(
          ...itemSessions.map((session) => {
            return sessionPresentationService.resolveSessionActivityAt({ session })
          }),
        )
        const isActive = itemSessions.some((session) => {
          return sessionPresentationService.resolveIsSessionActive({ session })
        })

        return { activityAt, isActive, item }
      })
      .sort((first, second) => {
        return Number(second.isActive) - Number(first.isActive) || second.activityAt - first.activityAt
      })
      .map(({ item }) => {
        return item
      })
  },

  resolveSessionsStatus: (params: { sessions: SessionInfo[] }): SessionStatusMapper => {
    const { sessions } = params
    const { busy, unknown, waiting } = sessionPresentationService.resolveStatusCounts({ sessions })

    if (waiting > 0) {
      return SessionStatusMapper.WAITING
    }

    if (busy > 0) {
      return SessionStatusMapper.BUSY
    }

    if (unknown > 0) {
      return SessionStatusMapper.UNKNOWN
    }

    return SessionStatusMapper.IDLE
  },

  resolveSessionsWord: (params: { count: number }): string => {
    const { count } = params

    if (count === 1) {
      return 'session'
    }

    return 'sessions'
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

  resolveStatusCounts: (params: {
    sessions: SessionInfo[]
  }): { busy: number; idle: number; unknown: number; waiting: number } => {
    const { sessions } = params
    const statuses = sessions.map((session) => {
      return session.status
    })

    return {
      busy: statuses.filter((status) => {
        return status === SessionStatusMapper.BUSY
      }).length,
      idle: statuses.filter((status) => {
        return status === SessionStatusMapper.IDLE
      }).length,
      unknown: statuses.filter((status) => {
        return status === SessionStatusMapper.UNKNOWN
      }).length,
      waiting: statuses.filter((status) => {
        return status === SessionStatusMapper.WAITING
      }).length,
    }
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

  resolveVisibleGroupSessions: (params: { group: SessionGroup; isExpanded: boolean }): SessionInfo[] => {
    const { group, isExpanded } = params

    if (isExpanded) {
      return [...group.sessions]
    }

    const newestInactiveSession = group.sessions.find((session) => {
      return !sessionPresentationService.resolveIsSessionActive({ session })
    })

    return group.sessions.filter((session) => {
      return session === newestInactiveSession || sessionPresentationService.resolveIsSessionActive({ session })
    })
  },
}
