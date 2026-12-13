// Covers: filesystem discovery, head/tail JSONL summary extraction, parent
// transcript filtering, fallback project scanning, and mtime caching of
// SessionsClaudeSubagentQueryService against temporary ~/.claude directories.

import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { SessionsClaudeSubagentParserService } from '#src/main/business/service/sessions/claude-subagent-parser-service'
import { SessionsClaudeSubagentQueryService } from '#src/main/business/service/sessions/claude-subagent-query-service'
import { SessionProviderMapper } from '#src/shared/business/enum/session-provider-mapper-enum'
import { SessionStatusMapper } from '#src/shared/business/enum/session-status-mapper-enum'
import { type SessionInfo } from '#src/shared/business/model/session-model'

const createSession = (params: Partial<SessionInfo> = {}): SessionInfo => {
  return {
    cwd: '/Users/demo/project.alpha_1',
    kind: 'interactive',
    name: 'Demo session',
    pid: 123,
    provider: SessionProviderMapper.CLAUDE_CODE,
    sessionId: 'sess-local-1',
    startedAt: Date.parse('2026-12-13T13:00:00.000Z'),
    status: SessionStatusMapper.BUSY,
    ...params,
  }
}

const withTempHome = async (callback: (homeDir: string) => Promise<void>): Promise<void> => {
  const homeDir = await mkdtemp(join(tmpdir(), 'usage-pulse-claude-subagents-'))

  try {
    await callback(homeDir)
  } finally {
    await rm(homeDir, { force: true, recursive: true })
  }
}

describe('SessionsClaudeSubagentQueryService', () => {
  it('reads meta files, head/tail jsonl timestamps, and filtered parent events for sanitized paths with dots and underscores', async () => {
    await withTempHome(async (homeDir) => {
      const projectDir = join(homeDir, '.claude', 'projects', '-Users-demo-project-alpha-1')
      const subagentsDir = join(projectDir, 'sess-local-1', 'subagents')
      const transcriptPath = join(projectDir, 'sess-local-1.jsonl')

      await mkdir(subagentsDir, { recursive: true })
      await writeFile(
        join(subagentsDir, 'agent-a111.meta.json'),
        JSON.stringify({
          agentType: 'Explore',
          description: 'Explore routes',
          toolUseId: 'toolu_1',
        }),
        'utf8',
      )
      await writeFile(
        join(subagentsDir, 'agent-a111.jsonl'),
        [
          JSON.stringify({ timestamp: '2026-12-13T13:05:00.000Z', type: 'user' }),
          'x'.repeat(20_000),
          JSON.stringify({
            message: { model: 'claude-sonnet-4-5' },
            timestamp: '2026-12-13T13:05:45.000Z',
            type: 'assistant',
          }),
        ].join('\n'),
        'utf8',
      )
      await writeFile(
        transcriptPath,
        [
          JSON.stringify({ shape: { system: [{ text: 'Agent <task-notification>' }] }, type: 'api-request-shape' }),
          JSON.stringify({
            message: { content: [{ id: 'toolu_read', input: { file_path: '/a' }, name: 'Read', type: 'tool_use' }] },
            timestamp: '2026-12-13T13:04:00.000Z',
            type: 'assistant',
          }),
          JSON.stringify({
            message: { content: [{ content: 'huge file body', tool_use_id: 'toolu_read', type: 'tool_result' }] },
            timestamp: '2026-12-13T13:04:01.000Z',
            type: 'user',
          }),
          JSON.stringify({
            message: {
              content: [
                {
                  id: 'toolu_1',
                  input: { description: 'Explore routes', subagent_type: 'Explore' },
                  name: 'Agent',
                  type: 'tool_use',
                },
              ],
            },
            timestamp: '2026-12-13T13:04:59.000Z',
            type: 'assistant',
          }),
          JSON.stringify({
            message: { content: [{ content: 'launched', tool_use_id: 'toolu_1', type: 'tool_result' }] },
            timestamp: '2026-12-13T13:05:00.000Z',
            toolUseResult: { agentId: 'a111', isAsync: true, status: 'async_launched' },
            type: 'user',
          }),
        ].join('\n'),
        'utf8',
      )

      const queryService = new SessionsClaudeSubagentQueryService({ homeDir })
      const parserService = new SessionsClaudeSubagentParserService()
      const session = createSession()
      const rawBySessionId = await queryService.fetchSubagentsBySessionId({ sessions: [session] })
      const raw = rawBySessionId.get('sess-local-1')

      expect(raw?.parentEventLines).toHaveLength(2)
      expect(raw?.metaEntries).toHaveLength(1)
      expect(raw?.metaEntries[0]?.fallbackModel).toBe('claude-sonnet-4-5')

      const enriched = parserService.enrichSessions({ rawBySessionId, sessions: [session] })

      expect(enriched[0]?.subagents).toEqual([
        {
          agent: 'Explore',
          model: 'claude-sonnet-4-5',
          name: 'Explore routes',
          sessionId: 'a111',
          startedAt: Date.parse('2026-12-13T13:04:59.000Z'),
          status: SessionStatusMapper.BUSY,
          updatedAt: Date.parse('2026-12-13T13:05:45.000Z'),
        },
      ])
    })
  })

  it('falls back to scanning projects when the session cwd differs from the stored project folder', async () => {
    await withTempHome(async (homeDir) => {
      const subagentsDir = join(homeDir, '.claude', 'projects', '-other-worktree', 'sess-worktree', 'subagents')

      await mkdir(subagentsDir, { recursive: true })
      await writeFile(
        join(subagentsDir, 'agent-a222.meta.json'),
        JSON.stringify({
          agentType: 'claude',
          description: 'Worktree worker',
          model: 'claude-opus-5-5',
        }),
        'utf8',
      )

      const queryService = new SessionsClaudeSubagentQueryService({ homeDir })
      const rawBySessionId = await queryService.fetchSubagentsBySessionId({
        sessions: [createSession({ cwd: '/different/symlink/path', sessionId: 'sess-worktree' })],
      })

      expect(rawBySessionId.get('sess-worktree')?.metaEntries.map((entry) => entry.agentId)).toEqual(['a222'])
    })
  })

  it('invalidates the parent transcript cache when the transcript mtime advances', async () => {
    await withTempHome(async (homeDir) => {
      const projectDir = join(homeDir, '.claude', 'projects', '-Users-demo-project-alpha-1')
      const transcriptPath = join(projectDir, 'sess-cache.jsonl')

      await mkdir(projectDir, { recursive: true })
      const launchLine = JSON.stringify({
        message: {
          content: [
            {
              id: 'toolu_c1',
              input: { description: 'Initial task', subagent_type: 'claude' },
              name: 'Agent',
              type: 'tool_use',
            },
          ],
        },
        timestamp: '2026-12-13T13:05:00.000Z',
        type: 'assistant',
      })
      const asyncLine = JSON.stringify({
        message: { content: [{ content: 'ok', tool_use_id: 'toolu_c1', type: 'tool_result' }] },
        timestamp: '2026-12-13T13:05:00.050Z',
        toolUseResult: { agentId: 'a_cache', isAsync: true, status: 'async_launched' },
        type: 'user',
      })

      await writeFile(transcriptPath, `${launchLine}\n${asyncLine}\n`, 'utf8')
      const firstTime = new Date('2026-12-13T13:05:01.000Z')
      await utimes(transcriptPath, firstTime, firstTime)

      const queryService = new SessionsClaudeSubagentQueryService({ homeDir })
      const parserService = new SessionsClaudeSubagentParserService()
      const session = createSession({ sessionId: 'sess-cache' })

      const firstRaw = await queryService.fetchSubagentsBySessionId({ sessions: [session] })
      expect(
        parserService.enrichSessions({ rawBySessionId: firstRaw, sessions: [session] })[0]?.subagents,
      ).toHaveLength(1)

      const completionLine = JSON.stringify({
        content:
          '<task-notification>\n<task-id>a_cache</task-id>\n<status>completed</status>\n<summary>Agent "Initial task" finished</summary>\n</task-notification>',
        operation: 'enqueue',
        timestamp: '2026-12-13T13:05:20.000Z',
        type: 'queue-operation',
      })
      await writeFile(transcriptPath, `${launchLine}\n${asyncLine}\n${completionLine}\n`, 'utf8')
      const secondTime = new Date('2026-12-13T13:05:21.000Z')
      await utimes(transcriptPath, secondTime, secondTime)

      const secondRaw = await queryService.fetchSubagentsBySessionId({ sessions: [session] })
      expect(
        parserService.enrichSessions({ rawBySessionId: secondRaw, sessions: [session] })[0]?.subagents,
      ).toBeUndefined()
    })
  })

  it('skips non-claude sessions and returns an empty map when ~/.claude/projects does not exist', async () => {
    await withTempHome(async (homeDir) => {
      const queryService = new SessionsClaudeSubagentQueryService({ homeDir })
      const rawBySessionId = await queryService.fetchSubagentsBySessionId({
        sessions: [
          createSession({ provider: SessionProviderMapper.OPENCODE, sessionId: 'ses_op' }),
          createSession({ sessionId: 'sess-missing' }),
        ],
      })

      expect(rawBySessionId.size).toBe(0)
    })
  })
})
