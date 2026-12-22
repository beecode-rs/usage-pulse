// Covers: filesystem discovery, head/tail JSONL summary extraction, parent
// transcript filtering (including the incremental fold and the append-only
// precondition), fallback project scanning, mtime caching of the meta text
// and the JSONL summary, and the project-directory cache of
// SessionsClaudeSubagentQueryService against temporary ~/.claude
// directories: the cached directory is re-probed every poll (a subagents
// directory created after the transcript is picked up), a fresh scan is not
// re-run for a cached session, negative results are re-probed, and the tail
// reader state eviction (while the consumer caches keep their entries)
// forces a full re-read.

import { appendFile, chmod, link, mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { SessionsClaudeSubagentParserService } from '#src/main/business/service/sessions/claude-subagent-parser-service'
import { SessionsClaudeSubagentQueryService } from '#src/main/business/service/sessions/claude-subagent-query-service'
import { JsonlTailReaderService } from '#src/main/lib/jsonl-tail-reader/service'
import { constant } from '#src/main/util/constant'
import { SessionProviderMapper } from '#src/shared/business/enum/session-provider-mapper-enum'
import { SessionStatusMapper } from '#src/shared/business/enum/session-status-mapper-enum'
import { type SessionInfo } from '#src/shared/business/model/session-model'

// chmod 0o000 based unreadable-file assertions cannot fail under root (Docker
// CI), where the mode is not restrictive.
const isRunningAsRoot = process.getuid?.() === 0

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

// Exposes the shared tail reader so a scenario can evict its state map (the
// reader clears the whole map at the entry limit) while the consumer caches
// keep their entries.
class TailReaderProbeQueryService extends SessionsClaudeSubagentQueryService {
  readTailReader(): JsonlTailReaderService {
    return this._tailReaderService
  }
}

// Fills the reader's state map to its limit with distinct dummy paths so the
// next read clears it, evicting the real path's cursor.
const evictTailReaderState = async (params: { dirPath: string; reader: JsonlTailReaderService }): Promise<void> => {
  const templatePath = join(params.dirPath, 'evict-template.jsonl')
  await writeFile(templatePath, '', 'utf8')
  const dummyPaths = Array.from({ length: constant.jsonlTailReader.cacheEntryLimit }, (_element, index) => {
    return join(params.dirPath, `evict-${String(index)}.jsonl`)
  })
  await Promise.all(
    dummyPaths.map((dummyPath) => {
      return link(templatePath, dummyPath)
    }),
  )
  await dummyPaths.reduce(async (previous, dummyPath) => {
    await previous
    await params.reader.readAppendedLines({ filePath: dummyPath })
  }, Promise.resolve())
}

const resolveLaunchAndAsyncLines = (): { asyncLine: string; launchLine: string } => {
  return {
    asyncLine: JSON.stringify({
      message: { content: [{ content: 'ok', tool_use_id: 'toolu_r1', type: 'tool_result' }] },
      timestamp: '2026-12-13T13:50:00.050Z',
      toolUseResult: { agentId: 'a_r1', isAsync: true, status: 'async_launched' },
      type: 'user',
    }),
    launchLine: JSON.stringify({
      message: {
        content: [
          {
            id: 'toolu_r1',
            input: { description: 'Re-probe agent', subagent_type: 'claude' },
            name: 'Agent',
            type: 'tool_use',
          },
        ],
      },
      timestamp: '2026-12-13T13:50:00.000Z',
      type: 'assistant',
    }),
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
        // The trailing newline matters: the incremental tail reader hands out a
        // final line only once its line feed is on disk, like a real Claude JSONL.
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
        ]
          .join('\n')
          .concat('\n'),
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

  it('keeps the incremental parent events equal to a fresh full read after appends', async () => {
    await withTempHome(async (homeDir) => {
      const projectDir = join(homeDir, '.claude', 'projects', '-Users-demo-project-alpha-1')
      const subagentsDir = join(projectDir, 'sess-parity', 'subagents')
      const transcriptPath = join(projectDir, 'sess-parity.jsonl')

      await mkdir(subagentsDir, { recursive: true })
      await writeFile(
        join(subagentsDir, 'agent-a333.meta.json'),
        JSON.stringify({ agentType: 'claude', description: 'Parity agent' }),
        'utf8',
      )
      const launchLine = JSON.stringify({
        message: {
          content: [
            {
              id: 'toolu_p1',
              input: { description: 'Parity agent', subagent_type: 'claude' },
              name: 'Agent',
              type: 'tool_use',
            },
          ],
        },
        timestamp: '2026-12-13T13:10:00.000Z',
        type: 'assistant',
      })
      const asyncLine = JSON.stringify({
        message: { content: [{ content: 'ok', tool_use_id: 'toolu_p1', type: 'tool_result' }] },
        timestamp: '2026-12-13T13:10:01.000Z',
        toolUseResult: { agentId: 'a333', isAsync: true, status: 'async_launched' },
        type: 'user',
      })
      // A plain tool_result referencing the tool_use id: relevant only because
      // the definition (the Agent tool_use line) came earlier in the file.
      const referenceLine = JSON.stringify({
        message: { content: [{ content: 'parity result', tool_use_id: 'toolu_p1', type: 'tool_result' }] },
        timestamp: '2026-12-13T13:10:02.000Z',
        type: 'user',
      })
      await writeFile(transcriptPath, `${launchLine}\n${asyncLine}\n`, 'utf8')

      const session = createSession({ sessionId: 'sess-parity' })
      const incrementalService = new SessionsClaudeSubagentQueryService({ homeDir })
      await incrementalService.fetchSubagentsBySessionId({ sessions: [session] })

      await appendFile(transcriptPath, `${referenceLine}\n`, 'utf8')
      const incrementalRaw = await incrementalService.fetchSubagentsBySessionId({ sessions: [session] })
      const freshService = new SessionsClaudeSubagentQueryService({ homeDir })
      const freshRaw = await freshService.fetchSubagentsBySessionId({ sessions: [session] })

      expect(incrementalRaw.get('sess-parity')).toEqual(freshRaw.get('sess-parity'))
      expect(incrementalRaw.get('sess-parity')?.parentEventLines).toHaveLength(3)
    })
  })

  it('drops a tool_result reference that precedes its tool_use definition', async () => {
    await withTempHome(async (homeDir) => {
      const projectDir = join(homeDir, '.claude', 'projects', '-Users-demo-project-alpha-1')
      const transcriptPath = join(projectDir, 'sess-precondition.jsonl')

      await mkdir(projectDir, { recursive: true })
      // The reference comes first, so its tool_use_id is not tracked yet and
      // the line is dropped; the definition line is still kept through its
      // Agent marker. The old two-pass filter would also have kept the
      // reference line (the first pass saw the later definition), which is
      // the documented append-only, chronological-transcript precondition.
      const referenceLine = JSON.stringify({
        message: { content: [{ content: 'early reference', tool_use_id: 'toolu_p2', type: 'tool_result' }] },
        timestamp: '2026-12-13T13:20:00.000Z',
        type: 'user',
      })
      const launchLine = JSON.stringify({
        message: {
          content: [
            {
              id: 'toolu_p2',
              input: { description: 'Late definition', subagent_type: 'claude' },
              name: 'Agent',
              type: 'tool_use',
            },
          ],
        },
        timestamp: '2026-12-13T13:20:01.000Z',
        type: 'assistant',
      })
      await writeFile(transcriptPath, `${referenceLine}\n${launchLine}\n`, 'utf8')

      const queryService = new SessionsClaudeSubagentQueryService({ homeDir })
      const rawBySessionId = await queryService.fetchSubagentsBySessionId({
        sessions: [createSession({ sessionId: 'sess-precondition' })],
      })

      expect(rawBySessionId.get('sess-precondition')?.parentEventLines).toEqual([launchLine])
    })
  })

  it.skipIf(isRunningAsRoot)(
    'serves the meta text from the mtime cache after the meta file becomes unreadable',
    async () => {
      await withTempHome(async (homeDir) => {
        const subagentsDir = join(
          homeDir,
          '.claude',
          'projects',
          '-Users-demo-project-alpha-1',
          'sess-meta',
          'subagents',
        )
        const metaPath = join(subagentsDir, 'agent-a444.meta.json')

        await mkdir(subagentsDir, { recursive: true })
        await writeFile(metaPath, JSON.stringify({ agentType: 'claude', description: 'Meta cache agent' }), 'utf8')

        const queryService = new SessionsClaudeSubagentQueryService({ homeDir })
        const session = createSession({ sessionId: 'sess-meta' })
        const firstRaw = await queryService.fetchSubagentsBySessionId({ sessions: [session] })

        try {
          await chmod(metaPath, 0o000)
          const secondRaw = await queryService.fetchSubagentsBySessionId({ sessions: [session] })

          expect(secondRaw.get('sess-meta')?.metaEntries).toEqual(firstRaw.get('sess-meta')?.metaEntries)
        } finally {
          await chmod(metaPath, 0o644)
        }
      })
    },
  )

  it('refreshes the jsonl summary when the agent jsonl grows', async () => {
    await withTempHome(async (homeDir) => {
      const subagentsDir = join(
        homeDir,
        '.claude',
        'projects',
        '-Users-demo-project-alpha-1',
        'sess-summary',
        'subagents',
      )
      const metaPath = join(subagentsDir, 'agent-a555.meta.json')
      const jsonlPath = join(subagentsDir, 'agent-a555.jsonl')

      await mkdir(subagentsDir, { recursive: true })
      await writeFile(metaPath, JSON.stringify({ agentType: 'claude', description: 'Summary cache agent' }), 'utf8')
      await writeFile(jsonlPath, `${JSON.stringify({ timestamp: '2026-12-13T13:30:00.000Z', type: 'user' })}\n`, 'utf8')

      const queryService = new SessionsClaudeSubagentQueryService({ homeDir })
      const session = createSession({ sessionId: 'sess-summary' })
      const firstRaw = await queryService.fetchSubagentsBySessionId({ sessions: [session] })
      expect(firstRaw.get('sess-summary')?.metaEntries[0]?.lastTimestampMs).toBe(Date.parse('2026-12-13T13:30:00.000Z'))

      const laterTimestampMs = Date.parse('2026-12-13T13:31:00.000Z')
      await appendFile(
        jsonlPath,
        `${JSON.stringify({ timestamp: '2026-12-13T13:31:00.000Z', type: 'assistant' })}\n`,
        'utf8',
      )
      const secondRaw = await queryService.fetchSubagentsBySessionId({ sessions: [session] })
      expect(secondRaw.get('sess-summary')?.metaEntries[0]?.lastTimestampMs).toBe(laterTimestampMs)
    })
  })

  it.skipIf(isRunningAsRoot)(
    'serves the jsonl summary from the cache after the agent jsonl becomes unreadable',
    async () => {
      await withTempHome(async (homeDir) => {
        const subagentsDir = join(
          homeDir,
          '.claude',
          'projects',
          '-Users-demo-project-alpha-1',
          'sess-summary',
          'subagents',
        )
        const metaPath = join(subagentsDir, 'agent-a555.meta.json')
        const jsonlPath = join(subagentsDir, 'agent-a555.jsonl')

        await mkdir(subagentsDir, { recursive: true })
        await writeFile(metaPath, JSON.stringify({ agentType: 'claude', description: 'Summary cache agent' }), 'utf8')
        await writeFile(
          jsonlPath,
          `${JSON.stringify({ timestamp: '2026-12-13T13:30:00.000Z', type: 'user' })}\n`,
          'utf8',
        )

        const queryService = new SessionsClaudeSubagentQueryService({ homeDir })
        const session = createSession({ sessionId: 'sess-summary' })
        await queryService.fetchSubagentsBySessionId({ sessions: [session] })

        const laterTimestampMs = Date.parse('2026-12-13T13:31:00.000Z')
        await appendFile(
          jsonlPath,
          `${JSON.stringify({ timestamp: '2026-12-13T13:31:00.000Z', type: 'assistant' })}\n`,
          'utf8',
        )
        const secondRaw = await queryService.fetchSubagentsBySessionId({ sessions: [session] })
        expect(secondRaw.get('sess-summary')?.metaEntries[0]?.lastTimestampMs).toBe(laterTimestampMs)

        try {
          await chmod(jsonlPath, 0o000)
          const thirdRaw = await queryService.fetchSubagentsBySessionId({ sessions: [session] })

          expect(thirdRaw.get('sess-summary')?.metaEntries[0]?.lastTimestampMs).toBe(laterTimestampMs)
        } finally {
          await chmod(jsonlPath, 0o644)
        }
      })
    },
  )

  it('reuses the cached project directory and re-probes it instead of re-scanning, and re-probes a negative result', async () => {
    await withTempHome(async (homeDir) => {
      const projectsRoot = join(homeDir, '.claude', 'projects')
      const originalDir = join(projectsRoot, '-other-worktree', 'sess-cache-paths', 'subagents')
      const originalTranscriptPath = join(projectsRoot, '-other-worktree', 'sess-cache-paths.jsonl')

      await mkdir(originalDir, { recursive: true })
      await writeFile(
        join(originalDir, 'agent-a666.meta.json'),
        JSON.stringify({ agentType: 'claude', description: 'Original resolution' }),
        'utf8',
      )
      await writeFile(originalTranscriptPath, '', 'utf8')

      const queryService = new SessionsClaudeSubagentQueryService({ homeDir })
      const session = createSession({ cwd: '/different/symlink/path', sessionId: 'sess-cache-paths' })
      const firstRaw = await queryService.fetchSubagentsBySessionId({ sessions: [session] })
      expect(firstRaw.get('sess-cache-paths')?.metaEntries.map((entry) => entry.agentId)).toEqual(['a666'])

      // The original folder is gone and the decoy is the only folder a fresh
      // scan could match, but the cached directory is only re-probed (its
      // markers are gone, so the re-probe finds nothing): the session
      // resolves to nothing rather than to the decoy.
      await rm(join(projectsRoot, '-other-worktree'), { force: true, recursive: true })
      const decoyDir = join(projectsRoot, '-decoy-worktree', 'sess-cache-paths', 'subagents')
      await mkdir(decoyDir, { recursive: true })
      await writeFile(
        join(decoyDir, 'agent-a777.meta.json'),
        JSON.stringify({ agentType: 'claude', description: 'Decoy resolution' }),
        'utf8',
      )
      await writeFile(join(projectsRoot, '-decoy-worktree', 'sess-cache-paths.jsonl'), '', 'utf8')

      const secondRaw = await queryService.fetchSubagentsBySessionId({ sessions: [session] })
      expect(secondRaw.has('sess-cache-paths')).toBe(false)

      const negativeSession = createSession({ cwd: '/neg/probe', sessionId: 'sess-negative' })
      const negativeFirstRaw = await queryService.fetchSubagentsBySessionId({ sessions: [negativeSession] })
      expect(negativeFirstRaw.has('sess-negative')).toBe(false)

      const negativeTranscriptPath = join(projectsRoot, '-neg-probe', 'sess-negative.jsonl')
      await mkdir(join(projectsRoot, '-neg-probe'), { recursive: true })
      await writeFile(
        negativeTranscriptPath,
        `${JSON.stringify({
          message: { content: [{ content: 'found later', tool_use_id: 'toolu_n1', type: 'tool_result' }] },
          timestamp: '2026-12-13T13:40:00.000Z',
          type: 'user',
        })}\n${JSON.stringify({
          message: {
            content: [
              {
                id: 'toolu_n1',
                input: { description: 'Negative probe', subagent_type: 'claude' },
                name: 'Agent',
                type: 'tool_use',
              },
            ],
          },
          timestamp: '2026-12-13T13:40:01.000Z',
          type: 'assistant',
        })}\n`,
        'utf8',
      )
      const negativeSecondRaw = await queryService.fetchSubagentsBySessionId({ sessions: [negativeSession] })
      expect(negativeSecondRaw.get('sess-negative')?.parentEventLines).toHaveLength(1)
    })
  })

  it('picks up a subagents directory created after the transcript on the direct project folder', async () => {
    await withTempHome(async (homeDir) => {
      const projectDir = join(homeDir, '.claude', 'projects', '-Users-demo-project-alpha-1')
      const transcriptPath = join(projectDir, 'sess-late-meta.jsonl')
      const { asyncLine, launchLine } = resolveLaunchAndAsyncLines()

      await mkdir(projectDir, { recursive: true })
      await writeFile(transcriptPath, `${launchLine}\n${asyncLine}\n`, 'utf8')

      const queryService = new SessionsClaudeSubagentQueryService({ homeDir })
      const session = createSession({ sessionId: 'sess-late-meta' })
      const firstRaw = await queryService.fetchSubagentsBySessionId({ sessions: [session] })
      expect(firstRaw.get('sess-late-meta')?.parentEventLines).toHaveLength(2)
      expect(firstRaw.get('sess-late-meta')?.metaEntries).toHaveLength(0)

      const subagentsDir = join(projectDir, 'sess-late-meta', 'subagents')
      await mkdir(subagentsDir, { recursive: true })
      await writeFile(
        join(subagentsDir, 'agent-a888.meta.json'),
        JSON.stringify({ agentType: 'claude', description: 'Late subagent' }),
        'utf8',
      )
      await writeFile(
        join(subagentsDir, 'agent-a888.jsonl'),
        `${JSON.stringify({ timestamp: '2026-12-13T13:55:00.000Z', type: 'user' })}\n`,
        'utf8',
      )

      const secondRaw = await queryService.fetchSubagentsBySessionId({ sessions: [session] })
      expect(secondRaw.get('sess-late-meta')?.parentEventLines).toHaveLength(2)
      expect(secondRaw.get('sess-late-meta')?.metaEntries.map((entry) => entry.agentId)).toEqual(['a888'])
    })
  })

  it('picks up a subagents directory created after the transcript on a scanned project folder', async () => {
    await withTempHome(async (homeDir) => {
      const projectDir = join(homeDir, '.claude', 'projects', '-scanned-worktree')
      const transcriptPath = join(projectDir, 'sess-scan-late.jsonl')
      const { asyncLine, launchLine } = resolveLaunchAndAsyncLines()

      await mkdir(projectDir, { recursive: true })
      await writeFile(transcriptPath, `${launchLine}\n${asyncLine}\n`, 'utf8')

      const queryService = new SessionsClaudeSubagentQueryService({ homeDir })
      const session = createSession({ cwd: '/different/symlink/path', sessionId: 'sess-scan-late' })
      const firstRaw = await queryService.fetchSubagentsBySessionId({ sessions: [session] })
      expect(firstRaw.get('sess-scan-late')?.parentEventLines).toHaveLength(2)
      expect(firstRaw.get('sess-scan-late')?.metaEntries).toHaveLength(0)

      const subagentsDir = join(projectDir, 'sess-scan-late', 'subagents')
      await mkdir(subagentsDir, { recursive: true })
      await writeFile(
        join(subagentsDir, 'agent-a999.meta.json'),
        JSON.stringify({ agentType: 'claude', description: 'Scanned late subagent' }),
        'utf8',
      )

      const secondRaw = await queryService.fetchSubagentsBySessionId({ sessions: [session] })
      expect(secondRaw.get('sess-scan-late')?.parentEventLines).toHaveLength(2)
      expect(secondRaw.get('sess-scan-late')?.metaEntries.map((entry) => entry.agentId)).toEqual(['a999'])
    })
  })

  it('re-reads the full transcript when the tail reader state was evicted while the parent events cache remains', async () => {
    await withTempHome(async (homeDir) => {
      const projectDir = join(homeDir, '.claude', 'projects', '-Users-demo-project-alpha-1')
      const transcriptPath = join(projectDir, 'sess-evicted.jsonl')
      const { asyncLine, launchLine } = resolveLaunchAndAsyncLines()

      await mkdir(projectDir, { recursive: true })
      await writeFile(transcriptPath, `${launchLine}\n${asyncLine}\n`, 'utf8')

      const queryService = new TailReaderProbeQueryService({ homeDir })
      const session = createSession({ sessionId: 'sess-evicted' })
      const firstRaw = await queryService.fetchSubagentsBySessionId({ sessions: [session] })
      expect(firstRaw.get('sess-evicted')?.parentEventLines).toHaveLength(2)

      // Evicting the reader's state clears its cursor while the consumer
      // cache keeps the parent events entry: the next fetch must reset and
      // re-fold every line from a fresh entry instead of folding the full
      // file onto the cached entry (which would duplicate the lines).
      await evictTailReaderState({ dirPath: projectDir, reader: queryService.readTailReader() })
      const referenceLine = JSON.stringify({
        message: { content: [{ content: 'evicted result', tool_use_id: 'toolu_r1', type: 'tool_result' }] },
        timestamp: '2026-12-13T13:50:01.000Z',
        type: 'user',
      })
      await appendFile(transcriptPath, `${referenceLine}\n`, 'utf8')

      const secondRaw = await queryService.fetchSubagentsBySessionId({ sessions: [session] })
      expect(secondRaw.get('sess-evicted')?.parentEventLines).toEqual([launchLine, asyncLine, referenceLine])
    })
  })
})
