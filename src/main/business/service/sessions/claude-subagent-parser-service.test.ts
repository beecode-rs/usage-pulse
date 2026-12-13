// Supplements: ./claude-subagent-parser-service.contract.yaml
// Covers: multi-step lifecycle sequences and edge cases that are clearer as
// structured Vitest assertions than inline YAML JSON strings: foreground
// Agent/Task launches and interruptions, SendMessage resume and error revert,
// Agent resume, user-resumed task notifications, out-of-order user dequeue
// notifications carrying an older sentAtMs, non-subagent background bash
// notifications, nested meta-only subagents, previous-process crash filtering,
// and end-to-end remote envelope -> SessionsParserService -> enrichSessions.

import { describe, expect, it } from 'vitest'

import {
  type ClaudeSessionSubagentsRaw,
  SessionsClaudeSubagentParserService,
} from '#src/main/business/service/sessions/claude-subagent-parser-service'
import { SessionsParserService } from '#src/main/business/service/sessions/parser-service'
import { constant } from '#src/main/util/constant'
import { SessionProviderMapper } from '#src/shared/business/enum/session-provider-mapper-enum'
import { SessionStatusMapper } from '#src/shared/business/enum/session-status-mapper-enum'

const sessionStartedAt = Date.parse('2026-12-13T13:03:00.000Z')

const parser = new SessionsClaudeSubagentParserService()

const assistantToolUseLine = (params: {
  id: string
  input: Record<string, unknown>
  name: string
  timestamp: string
}): string => {
  return JSON.stringify({
    message: {
      content: [{ id: params.id, input: params.input, name: params.name, type: 'tool_use' }],
    },
    timestamp: params.timestamp,
    type: 'assistant',
  })
}

const userToolResultLine = (params: {
  isError?: boolean
  timestamp: string
  toolUseId: string
  toolUseResult?: Record<string, unknown>
}): string => {
  return JSON.stringify({
    message: {
      content: [{ is_error: params.isError, tool_use_id: params.toolUseId, type: 'tool_result' }],
    },
    timestamp: params.timestamp,
    toolUseResult: params.toolUseResult,
    type: 'user',
  })
}

const queueNotificationLine = (params: {
  note?: string
  status: string
  summary: string
  taskId: string
  timestamp: string
  toolUseId?: string
}): string => {
  const parts = [
    '<task-notification>',
    `<task-id>${params.taskId}</task-id>`,
    ...(params.toolUseId === undefined ? [] : [`<tool-use-id>${params.toolUseId}</tool-use-id>`]),
    `<status>${params.status}</status>`,
    `<summary>${params.summary}</summary>`,
    ...(params.note === undefined ? [] : [`<note>${params.note}</note>`]),
    '</task-notification>',
  ]

  return JSON.stringify({
    content: parts.join('\n'),
    operation: 'enqueue',
    timestamp: params.timestamp,
    type: 'queue-operation',
  })
}

const userNotificationLine = (params: {
  note?: string
  sentAtMs?: number
  status: string
  summary: string
  taskId: string
  timestamp: string
}): string => {
  const parts = [
    '<task-notification>',
    `<task-id>${params.taskId}</task-id>`,
    `<status>${params.status}</status>`,
    `<summary>${params.summary}</summary>`,
    ...(params.note === undefined ? [] : [`<note>${params.note}</note>`]),
    '</task-notification>',
  ]

  return JSON.stringify({
    message: { content: parts.join('\n'), role: 'user' },
    sentAtMs: params.sentAtMs,
    timestamp: params.timestamp,
    type: 'user',
  })
}

describe('SessionsClaudeSubagentParserService [contract supplement]', () => {
  it('tracks an open foreground Agent or Task call until a non-async tool_result arrives', () => {
    const launchLine = assistantToolUseLine({
      id: 'toolu_fg_1',
      input: { description: 'Inspect routes', model: 'claude-sonnet-4-5', subagent_type: 'Explore' },
      name: 'Task',
      timestamp: '2026-12-13T13:05:00.000Z',
    })
    const activeRaw: ClaudeSessionSubagentsRaw = {
      metaEntries: [],
      parentEventLines: [launchLine],
      sessionId: 'sess-fg',
    }

    const whileRunning = parser.parseActiveSubagents({
      parentStartedAt: sessionStartedAt,
      parentStatus: SessionStatusMapper.BUSY,
      raw: activeRaw,
    })

    expect(whileRunning).toEqual([
      {
        agent: 'Explore',
        model: 'claude-sonnet-4-5',
        name: 'Inspect routes',
        sessionId: 'toolu_fg_1',
        startedAt: Date.parse('2026-12-13T13:05:00.000Z'),
        status: SessionStatusMapper.BUSY,
        updatedAt: Date.parse('2026-12-13T13:05:00.000Z'),
      },
    ])

    const finishedRaw: ClaudeSessionSubagentsRaw = {
      metaEntries: [
        {
          agentId: 'a_fg_1',
          firstTimestampMs: Date.parse('2026-12-13T13:05:00.100Z'),
          metaJson: JSON.stringify({
            agentType: 'Explore',
            description: 'Inspect routes',
            toolUseId: 'toolu_fg_1',
          }),
        },
      ],
      parentEventLines: [
        launchLine,
        userToolResultLine({
          isError: true,
          timestamp: '2026-12-13T13:05:10.000Z',
          toolUseId: 'toolu_fg_1',
        }),
      ],
      sessionId: 'sess-fg',
    }

    expect(
      parser.parseActiveSubagents({
        parentStartedAt: sessionStartedAt,
        parentStatus: SessionStatusMapper.BUSY,
        raw: finishedRaw,
      }),
    ).toEqual([])
  })

  it('drops failed, killed and stopped subagents', () => {
    const raw: ClaudeSessionSubagentsRaw = {
      metaEntries: [],
      parentEventLines: [
        assistantToolUseLine({
          id: 'call_fail',
          input: { description: 'Failing task', subagent_type: 'claude' },
          name: 'Agent',
          timestamp: '2026-12-13T13:05:00.000Z',
        }),
        userToolResultLine({
          timestamp: '2026-12-13T13:05:00.050Z',
          toolUseId: 'call_fail',
          toolUseResult: { agentId: 'a_fail', isAsync: true, status: 'async_launched' },
        }),
        assistantToolUseLine({
          id: 'call_kill',
          input: { description: 'Killed task', subagent_type: 'claude' },
          name: 'Agent',
          timestamp: '2026-12-13T13:05:01.000Z',
        }),
        userToolResultLine({
          timestamp: '2026-12-13T13:05:01.050Z',
          toolUseId: 'call_kill',
          toolUseResult: { agentId: 'a_kill', isAsync: true, status: 'async_launched' },
        }),
        queueNotificationLine({
          status: 'failed',
          summary: 'Agent "Failing task" failed',
          taskId: 'a_fail',
          timestamp: '2026-12-13T13:05:10.000Z',
        }),
        queueNotificationLine({
          status: 'killed',
          summary: 'Agent "Killed task" was stopped by user',
          taskId: 'a_kill',
          timestamp: '2026-12-13T13:05:11.000Z',
        }),
      ],
      sessionId: 'sess-errors',
    }

    expect(
      parser.parseActiveSubagents({
        parentStartedAt: sessionStartedAt,
        parentStatus: SessionStatusMapper.BUSY,
        raw,
      }),
    ).toEqual([])
  })

  it('reactivates a finished subagent when resumed by user, Agent resume or SendMessage, and reverts on SendMessage error', () => {
    const baseLines = [
      assistantToolUseLine({
        id: 'call_1',
        input: { description: 'Audit code', subagent_type: 'Explore' },
        name: 'Agent',
        timestamp: '2026-12-13T13:05:00.000Z',
      }),
      userToolResultLine({
        timestamp: '2026-12-13T13:05:00.050Z',
        toolUseId: 'call_1',
        toolUseResult: {
          agentId: 'a_resumable',
          isAsync: true,
          resolvedModel: 'claude-opus-5-5',
          status: 'async_launched',
        },
      }),
      queueNotificationLine({
        status: 'completed',
        summary: 'Agent "Audit code" finished',
        taskId: 'a_resumable',
        timestamp: '2026-12-13T13:05:20.000Z',
      }),
    ]

    const resumedByUser = parser.parseActiveSubagents({
      parentStartedAt: sessionStartedAt,
      parentStatus: SessionStatusMapper.BUSY,
      raw: {
        metaEntries: [],
        parentEventLines: [
          ...baseLines,
          queueNotificationLine({
            note: 'The user resumed this agent from its transcript view; it is running again.',
            status: 'running',
            summary: 'Agent "Audit code" was resumed by the user',
            taskId: 'a_resumable',
            timestamp: '2026-12-13T13:05:30.000Z',
          }),
        ],
        sessionId: 'sess-resume',
      },
    })

    expect(resumedByUser.map((subagent) => subagent.sessionId)).toEqual(['a_resumable'])

    const resumedBySendMessage = parser.parseActiveSubagents({
      parentStartedAt: sessionStartedAt,
      parentStatus: SessionStatusMapper.BUSY,
      raw: {
        metaEntries: [],
        parentEventLines: [
          ...baseLines,
          assistantToolUseLine({
            id: 'call_msg',
            input: { message: 'Check one more file', to: 'a_resumable' },
            name: 'SendMessage',
            timestamp: '2026-12-13T13:05:35.000Z',
          }),
          userToolResultLine({
            isError: false,
            timestamp: '2026-12-13T13:05:35.050Z',
            toolUseId: 'call_msg',
          }),
        ],
        sessionId: 'sess-resume',
      },
    })

    expect(resumedBySendMessage.map((subagent) => subagent.sessionId)).toEqual(['a_resumable'])

    const failedSendMessage = parser.parseActiveSubagents({
      parentStartedAt: sessionStartedAt,
      parentStatus: SessionStatusMapper.BUSY,
      raw: {
        metaEntries: [],
        parentEventLines: [
          ...baseLines,
          assistantToolUseLine({
            id: 'call_msg_err',
            input: { message: 'Check one more file', to: 'a_resumable' },
            name: 'SendMessage',
            timestamp: '2026-12-13T13:05:35.000Z',
          }),
          userToolResultLine({
            isError: true,
            timestamp: '2026-12-13T13:05:35.050Z',
            toolUseId: 'call_msg_err',
          }),
        ],
        sessionId: 'sess-resume',
      },
    })

    expect(failedSendMessage).toEqual([])
  })

  it('ignores an out-of-order dequeued user notification whose sentAtMs is older than the latest notification', () => {
    const parkedAt = Date.parse('2026-12-13T13:05:31.000Z')
    const raw: ClaudeSessionSubagentsRaw = {
      metaEntries: [],
      parentEventLines: [
        assistantToolUseLine({
          id: 'call_1',
          input: { description: 'Sleep for one hour', subagent_type: 'claude' },
          name: 'Agent',
          timestamp: '2026-12-13T13:05:18.000Z',
        }),
        userToolResultLine({
          timestamp: '2026-12-13T13:05:18.050Z',
          toolUseId: 'call_1',
          toolUseResult: { agentId: 'a_order', isAsync: true, status: 'async_launched' },
        }),
        queueNotificationLine({
          status: 'completed',
          summary: 'Agent "Sleep for one hour" is waiting on its own background work',
          taskId: 'a_order',
          timestamp: '2026-12-13T13:05:31.000Z',
        }),
        queueNotificationLine({
          status: 'completed',
          summary: 'Agent "Sleep for one hour" finished',
          taskId: 'a_order',
          timestamp: '2026-12-13T13:05:35.000Z',
        }),
        userNotificationLine({
          sentAtMs: parkedAt,
          status: 'completed',
          summary: 'Agent "Sleep for one hour" is waiting on its own background work',
          taskId: 'a_order',
          timestamp: '2026-12-13T13:05:39.000Z',
        }),
      ],
      sessionId: 'sess-order',
    }

    expect(
      parser.parseActiveSubagents({
        parentStartedAt: sessionStartedAt,
        parentStatus: SessionStatusMapper.BUSY,
        raw,
      }),
    ).toEqual([])
  })

  it('ignores non-subagent background bash notifications and includes active nested meta-only subagents', () => {
    const raw: ClaudeSessionSubagentsRaw = {
      metaEntries: [
        {
          agentId: 'a_nested_active',
          fallbackModel: 'claude-sonnet-4-5',
          firstTimestampMs: Date.parse('2026-12-13T13:06:00.000Z'),
          lastTimestampMs: Date.parse('2026-12-13T13:06:05.000Z'),
          metaJson: JSON.stringify({
            agentType: 'code-explorer',
            description: 'Nested worker',
            spawnDepth: 2,
          }),
        },
        {
          agentId: 'a_nested_done',
          firstTimestampMs: Date.parse('2026-12-13T13:05:50.000Z'),
          lastTimestampMs: Date.parse('2026-12-13T13:05:55.000Z'),
          metaJson: JSON.stringify({
            agentType: 'code-explorer',
            description: 'Finished nested worker',
            finished: true,
            spawnDepth: 2,
          }),
        },
      ],
      parentEventLines: [
        queueNotificationLine({
          status: 'completed',
          summary: 'Background command "npm test" completed',
          taskId: 'bmymrj3s0',
          timestamp: '2026-12-13T13:06:02.000Z',
        }),
      ],
      sessionId: 'sess-nested',
    }

    expect(
      parser.parseActiveSubagents({
        parentStartedAt: sessionStartedAt,
        parentStatus: SessionStatusMapper.BUSY,
        raw,
      }),
    ).toEqual([
      {
        agent: 'code-explorer',
        model: 'claude-sonnet-4-5',
        name: 'Nested worker',
        sessionId: 'a_nested_active',
        startedAt: Date.parse('2026-12-13T13:06:00.000Z'),
        status: SessionStatusMapper.BUSY,
        updatedAt: Date.parse('2026-12-13T13:06:05.000Z'),
      },
    ])
  })

  it('drops stale subagents from an earlier process run before parentStartedAt on resumed sessions', () => {
    const yesterdayTs = '2026-12-12T10:00:00.000Z'
    const raw: ClaudeSessionSubagentsRaw = {
      metaEntries: [
        {
          agentId: 'a_crashed_yesterday',
          firstTimestampMs: Date.parse(yesterdayTs),
          lastTimestampMs: Date.parse(yesterdayTs),
          metaJson: JSON.stringify({
            agentType: 'claude',
            description: 'Crashed run',
            model: 'claude-opus-5-5',
          }),
        },
      ],
      parentEventLines: [
        assistantToolUseLine({
          id: 'call_old',
          input: { description: 'Crashed run', subagent_type: 'claude' },
          name: 'Agent',
          timestamp: yesterdayTs,
        }),
        userToolResultLine({
          timestamp: yesterdayTs,
          toolUseId: 'call_old',
          toolUseResult: { agentId: 'a_crashed_yesterday', isAsync: true, status: 'async_launched' },
        }),
      ],
      sessionId: 'sess-resumed',
    }

    expect(
      parser.parseActiveSubagents({
        parentStartedAt: sessionStartedAt,
        parentStatus: SessionStatusMapper.IDLE,
        raw,
      }),
    ).toEqual([])
  })

  it('enriches remote claude sessions end to end from the ssh envelope format', () => {
    const stdout = [
      JSON.stringify([
        {
          cwd: '/home/milos',
          kind: 'interactive',
          name: 'Long-lived sleeping subagents',
          pid: 2219806,
          sessionId: 'dc98f8d4-6d14-4c0b-9c92-4f214dbddc07',
          startedAt: sessionStartedAt,
          status: 'busy',
        },
        {
          cwd: '/home/milos/code/fireflyiii-mcp',
          kind: 'interactive',
          name: 'fireflyiii-mcp-b8',
          pid: 1431758,
          sessionId: '43ce3e99-b5a7-4673-9a9c-2bd46eedbdc1',
          startedAt: sessionStartedAt - 10_000,
          status: 'idle',
        },
      ]),
      constant.sessions.ssh.claudeSubagentsEnvelopeMarker,
      `${constant.sessions.ssh.claudeSubagentsSessionMarker}\tdc98f8d4-6d14-4c0b-9c92-4f214dbddc07`,
      `${constant.sessions.ssh.claudeSubagentsMetaMarker}\ta852c0f7e27348da3\t2026-12-13T13:05:19.869Z\t2026-12-13T13:05:32.118Z\tGLM-5.3`,
      JSON.stringify({
        agentType: 'claude',
        description: 'Sleep for one hour',
        finished: true,
        model: 'GLM-5.3[1m]',
        toolUseId: 'call_4e755',
      }),
      `${constant.sessions.ssh.claudeSubagentsMetaMarker}\taaf0c73450e0b2a16\t2026-12-13T13:05:18.067Z\t2026-12-13T13:05:31.246Z\tGLM-5.3`,
      JSON.stringify({
        agentType: 'claude',
        description: 'Sleep for one hour',
        finished: true,
        model: 'GLM-5.3[1m]',
        toolUseId: 'call_33d63',
      }),
      constant.sessions.ssh.claudeSubagentsEventsMarker,
      assistantToolUseLine({
        id: 'call_33d63',
        input: { description: 'Sleep for one hour', subagent_type: 'claude' },
        name: 'Agent',
        timestamp: '2026-12-13T13:05:18.064Z',
      }),
      userToolResultLine({
        timestamp: '2026-12-13T13:05:18.070Z',
        toolUseId: 'call_33d63',
        toolUseResult: { agentId: 'aaf0c73450e0b2a16', isAsync: true, status: 'async_launched' },
      }),
      assistantToolUseLine({
        id: 'call_4e755',
        input: { description: 'Sleep for one hour', subagent_type: 'claude' },
        name: 'Agent',
        timestamp: '2026-12-13T13:05:19.867Z',
      }),
      userToolResultLine({
        timestamp: '2026-12-13T13:05:19.872Z',
        toolUseId: 'call_4e755',
        toolUseResult: { agentId: 'a852c0f7e27348da3', isAsync: true, status: 'async_launched' },
      }),
      queueNotificationLine({
        note: 'This agent stopped with background work of its own still running.',
        status: 'completed',
        summary: 'Agent "Sleep for one hour" is waiting on its own background work',
        taskId: 'aaf0c73450e0b2a16',
        timestamp: '2026-12-13T13:05:31.254Z',
        toolUseId: 'call_33d63',
      }),
      queueNotificationLine({
        note: 'This agent stopped with background work of its own still running.',
        status: 'completed',
        summary: 'Agent "Sleep for one hour" is waiting on its own background work',
        taskId: 'a852c0f7e27348da3',
        timestamp: '2026-12-13T13:05:32.120Z',
        toolUseId: 'call_4e755',
      }),
    ].join('\n')

    const { agentsStdout, rawBySessionId } = parser.parseRemoteEnvelope({ stdout })
    const baseSessions = new SessionsParserService().parseSessionEntries({ stdout: agentsStdout })
    const enriched = parser.enrichSessions({ rawBySessionId, sessions: baseSessions })

    expect(enriched).toEqual([
      {
        cwd: '/home/milos',
        kind: 'interactive',
        name: 'Long-lived sleeping subagents',
        ownStatus: SessionStatusMapper.BUSY,
        pid: 2219806,
        provider: SessionProviderMapper.CLAUDE_CODE,
        sessionId: 'dc98f8d4-6d14-4c0b-9c92-4f214dbddc07',
        startedAt: sessionStartedAt,
        status: SessionStatusMapper.BUSY,
        subagents: [
          {
            agent: 'claude',
            model: 'GLM-5.3[1m]',
            name: 'Sleep for one hour',
            sessionId: 'aaf0c73450e0b2a16',
            startedAt: Date.parse('2026-12-13T13:05:18.064Z'),
            status: SessionStatusMapper.BUSY,
            updatedAt: Date.parse('2026-12-13T13:05:31.254Z'),
          },
          {
            agent: 'claude',
            model: 'GLM-5.3[1m]',
            name: 'Sleep for one hour',
            sessionId: 'a852c0f7e27348da3',
            startedAt: Date.parse('2026-12-13T13:05:19.867Z'),
            status: SessionStatusMapper.BUSY,
            updatedAt: Date.parse('2026-12-13T13:05:32.120Z'),
          },
        ],
      },
      {
        cwd: '/home/milos/code/fireflyiii-mcp',
        kind: 'interactive',
        name: 'fireflyiii-mcp-b8',
        pid: 1431758,
        provider: SessionProviderMapper.CLAUDE_CODE,
        sessionId: '43ce3e99-b5a7-4673-9a9c-2bd46eedbdc1',
        startedAt: sessionStartedAt - 10_000,
        status: SessionStatusMapper.IDLE,
      },
    ])
    expect(Object.hasOwn(enriched[1] as object, 'subagents')).toBe(false)
    expect(Object.hasOwn(enriched[1] as object, 'ownStatus')).toBe(false)
  })
})
