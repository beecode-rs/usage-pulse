// Covers: the incremental transcript enrichment of SessionTranscriptService
// against temporary ~/.claude directories. The oracle for every step is a
// fresh ClaudeTranscriptParserService parsing the whole file content, so the
// incremental fold (appended lines onto the cached parse state, including
// partial-line steps) must equal the full parse. The remaining tests pin the
// cache behaviour: an unchanged file serves the cached transcript without
// reading (the file is made unreadable), truncation and rename rewrites
// recompute, sessions without a reachable transcript or without signal come
// back untouched, and the consumer cache eviction (simulated by seeding dummy
// entries until the limit) forces a full re-read through the reset request
// instead of tail-only lines.

import { appendFile, chmod, link, mkdir, mkdtemp, rm, rename, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { SessionTranscriptService } from '#src/main/business/service/session-transcript-service'
import { ClaudeTranscriptParserService } from '#src/main/lib/claude-transcript-parser/service'
import { JsonlTailReaderService } from '#src/main/lib/jsonl-tail-reader/service'
import { constant } from '#src/main/util/constant'
import { SessionProviderMapper } from '#src/shared/business/enum/session-provider-mapper-enum'
import { SessionStatusMapper } from '#src/shared/business/enum/session-status-mapper-enum'
import { type SessionInfo, type SessionTranscriptStats } from '#src/shared/business/model/session-model'

// chmod 0o000 based unreadable-file assertions cannot fail under root (Docker
// CI), where the mode is not restrictive.
const isRunningAsRoot = process.getuid?.() === 0

const createSession = (params: Partial<SessionInfo> = {}): SessionInfo => {
  return {
    cwd: '/Users/demo/project',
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

class CacheProbeSessionTranscriptService extends SessionTranscriptService {
  readTailReader(): JsonlTailReaderService {
    return this._tailReaderService
  }

  seedDummyCacheEntry(params: { filePath: string }): void {
    this._cacheByPath.set(params.filePath, {
      parseState: this._parserService.createParseState(),
      transcript: undefined,
    })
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

const withTempHome = async (callback: (homeDir: string) => Promise<void>): Promise<void> => {
  const homeDir = await mkdtemp(join(tmpdir(), 'usage-pulse-session-transcript-'))

  try {
    await callback(homeDir)
  } finally {
    await rm(homeDir, { force: true, recursive: true })
  }
}

const resolveTranscriptPath = (params: { homeDir: string; sessionId: string }): string => {
  return join(params.homeDir, '.claude', 'projects', '-Users-demo-project', `${params.sessionId}.jsonl`)
}

const resolveExpectedTranscript = (params: { content: string }): SessionTranscriptStats | undefined => {
  const parser = new ClaudeTranscriptParserService()
  const stats = parser.parseStats({ content: params.content })

  return parser.hasSignal(stats) ? stats : undefined
}

const resolveEnrichedTranscript = async (params: {
  homeDir: string
  service: SessionTranscriptService
  session: SessionInfo
}): Promise<SessionTranscriptStats | undefined> => {
  const enriched = await params.service.enrichSessions({ sessions: [params.session] })

  return enriched[0]?.transcript
}

describe('SessionTranscriptService', () => {
  it('keeps the incremental transcript equal to the full parse across append steps', async () => {
    await withTempHome(async (homeDir) => {
      const transcriptPath = resolveTranscriptPath({ homeDir, sessionId: 'sess-local-1' })
      await mkdir(join(homeDir, '.claude', 'projects', '-Users-demo-project'), { recursive: true })
      const service = new SessionTranscriptService({ homeDir })
      const session = createSession()
      let content = ''

      const appendAndExpect = async (params: { appendedContent: string }): Promise<void> => {
        content = `${content}${params.appendedContent}`
        await appendFile(transcriptPath, params.appendedContent, 'utf8')

        const transcript = await resolveEnrichedTranscript({ homeDir, service, session })

        expect(transcript).toEqual(resolveExpectedTranscript({ content }))
      }

      await appendAndExpect({
        appendedContent:
          '{"type":"user","isMeta":false,"gitBranch":"main","version":"2.1.241","timestamp":"2026-08-23T21:48:12.177Z"}\n',
      })
      await appendAndExpect({
        appendedContent:
          '{"type":"assistant","message":{"id":"msg_a","model":"glm-5.3","usage":{"input_tokens":100,"cache_read_input_tokens":200,"cache_creation_input_tokens":50,"output_tokens":10,"output_tokens_details":{"thinking_tokens":0}}},"timestamp":"2026-08-23T21:53:31.053Z"}\n',
      })
      // A partial line is held back, so the transcript still equals the full
      // parse of the content so far (the partial line is invalid JSON).
      await appendAndExpect({ appendedContent: '{"type":"ai-title","aiTitl' })
      await appendAndExpect({ appendedContent: 'e":"Step title"}\n' })
      await appendAndExpect({
        appendedContent: '{"type":"last-prompt","lastPrompt":"step prompt"}\n',
      })

      expect(resolveExpectedTranscript({ content })?.lastPrompt).toBe('step prompt')
    })
  })

  it.skipIf(isRunningAsRoot)('serves the cached transcript without reading when the file is unchanged', async () => {
    await withTempHome(async (homeDir) => {
      const transcriptPath = resolveTranscriptPath({ homeDir, sessionId: 'sess-local-1' })
      await mkdir(join(homeDir, '.claude', 'projects', '-Users-demo-project'), { recursive: true })
      await writeFile(
        transcriptPath,
        '{"type":"user","isMeta":false,"gitBranch":"main","version":"2.1.241","timestamp":"2026-08-23T21:48:12.177Z"}\n',
        'utf8',
      )
      const service = new SessionTranscriptService({ homeDir })
      const session = createSession()
      const firstTranscript = await resolveEnrichedTranscript({ homeDir, service, session })

      try {
        await chmod(transcriptPath, 0o000)
        const secondTranscript = await resolveEnrichedTranscript({ homeDir, service, session })

        expect(secondTranscript).toEqual(firstTranscript)
      } finally {
        await chmod(transcriptPath, 0o644)
      }
    })
  })

  it('recomputes from the new content after a truncation or a rename rewrite', async () => {
    await withTempHome(async (homeDir) => {
      const transcriptPath = resolveTranscriptPath({ homeDir, sessionId: 'sess-local-1' })
      const replacementPath = resolveTranscriptPath({ homeDir, sessionId: 'sess-replacement' })
      await mkdir(join(homeDir, '.claude', 'projects', '-Users-demo-project'), { recursive: true })
      const service = new SessionTranscriptService({ homeDir })
      const session = createSession()
      const firstContent =
        '{"type":"user","isMeta":false,"gitBranch":"main","version":"2.1.241","timestamp":"2026-08-23T21:48:12.177Z"}\n{"type":"assistant","message":{"id":"msg_a","model":"glm-5.3","usage":{"input_tokens":100,"output_tokens":5}},"timestamp":"2026-08-23T21:53:31.053Z"}\n'
      await writeFile(transcriptPath, firstContent, 'utf8')

      const firstTranscript = await resolveEnrichedTranscript({ homeDir, service, session })
      expect(firstTranscript).toEqual(resolveExpectedTranscript({ content: firstContent }))

      const truncatedContent =
        '{"type":"user","isMeta":false,"gitBranch":"feature/short","timestamp":"2026-08-23T22:10:00.000Z"}\n'
      await writeFile(transcriptPath, truncatedContent, 'utf8')
      const truncatedTranscript = await resolveEnrichedTranscript({ homeDir, service, session })
      expect(truncatedTranscript).toEqual(resolveExpectedTranscript({ content: truncatedContent }))

      const rewrittenContent =
        '{"type":"user","isMeta":false,"gitBranch":"detached","timestamp":"2026-08-23T22:20:00.000Z"}\n{"type":"last-prompt","lastPrompt":"renamed prompt"}\n'
      await writeFile(replacementPath, rewrittenContent, 'utf8')
      await rename(replacementPath, transcriptPath)
      const rewrittenTranscript = await resolveEnrichedTranscript({ homeDir, service, session })
      expect(rewrittenTranscript).toEqual(resolveExpectedTranscript({ content: rewrittenContent }))
    })
  })

  it('leaves sessions without a reachable transcript or without signal untouched', async () => {
    await withTempHome(async (homeDir) => {
      const signallessPath = resolveTranscriptPath({ homeDir, sessionId: 'sess-signalless' })
      await mkdir(join(homeDir, '.claude', 'projects', '-Users-demo-project'), { recursive: true })
      await writeFile(
        signallessPath,
        '{"type":"system","content":"hook","timestamp":"2026-08-23T21:48:30.000Z"}\n',
        'utf8',
      )
      const service = new SessionTranscriptService({ homeDir })
      const missingSession = createSession()
      const remoteSession = createSession({ hostId: 'host-1', sessionId: 'sess-remote' })
      const nonClaudeSession = createSession({ provider: SessionProviderMapper.OPENCODE, sessionId: 'ses_op' })
      const emptyCwdSession = createSession({ cwd: '' })
      const emptySessionIdSession = createSession({ sessionId: '' })
      const signallessSession = createSession({ sessionId: 'sess-signalless' })

      const enriched = await service.enrichSessions({
        sessions: [
          missingSession,
          remoteSession,
          nonClaudeSession,
          emptyCwdSession,
          emptySessionIdSession,
          signallessSession,
        ],
      })

      expect(enriched[0]).toBe(missingSession)
      expect(enriched[1]).toBe(remoteSession)
      expect(enriched[2]).toBe(nonClaudeSession)
      expect(enriched[3]).toBe(emptyCwdSession)
      expect(enriched[4]).toBe(emptySessionIdSession)
      expect(enriched[5]).toBe(signallessSession)
    })
  })

  it('re-reads the full file after the consumer cache eviction cleared the parse state', async () => {
    await withTempHome(async (homeDir) => {
      const projectDir = join(homeDir, '.claude', 'projects', '-Users-demo-project')
      const firstPath = join(projectDir, 'sess-local-1.jsonl')
      const secondPath = join(projectDir, 'sess-local-2.jsonl')
      const firstContent =
        '{"type":"user","isMeta":false,"gitBranch":"main","version":"2.1.241","timestamp":"2026-08-23T21:48:12.177Z"}\n'
      const secondContent =
        '{"type":"user","isMeta":false,"gitBranch":"other","timestamp":"2026-08-23T22:00:00.000Z"}\n'
      await mkdir(projectDir, { recursive: true })
      await writeFile(firstPath, firstContent, 'utf8')
      await writeFile(secondPath, secondContent, 'utf8')

      const service = new CacheProbeSessionTranscriptService({ homeDir })
      const firstSession = createSession({ sessionId: 'sess-local-1' })
      const secondSession = createSession({ sessionId: 'sess-local-2' })
      const firstTranscript = await resolveEnrichedTranscript({ homeDir, service, session: firstSession })
      expect(firstTranscript).toEqual(resolveExpectedTranscript({ content: firstContent }))

      // Seeding the map to the limit (the real entry plus dummies) makes the
      // next store clear the whole consumer cache: the second session's
      // enrichment evicts the first session's parse state while the tail
      // reader keeps its cursor for the first file.
      Array.from({ length: constant.sessionTranscript.cacheEntryLimit - 1 }, (_element, index) => {
        service.seedDummyCacheEntry({ filePath: join(projectDir, `dummy-${String(index)}.jsonl`) })
      })
      const secondTranscript = await resolveEnrichedTranscript({ homeDir, service, session: secondSession })
      expect(secondTranscript).toEqual(resolveExpectedTranscript({ content: secondContent }))

      const appendedLine =
        '{"type":"assistant","message":{"id":"msg_b","model":"glm-5.3","usage":{"input_tokens":7,"output_tokens":2}},"timestamp":"2026-08-23T22:30:00.000Z"}\n'
      await appendFile(firstPath, appendedLine, 'utf8')
      const evictedTranscript = await resolveEnrichedTranscript({ homeDir, service, session: firstSession })

      // The evicted parse state must trigger a reset request, so the result
      // is the full-file parse; a tail-only fold would miss the first line.
      expect(evictedTranscript).toEqual(resolveExpectedTranscript({ content: `${firstContent}${appendedLine}` }))
    })
  })

  it('re-reads the full file when the tail reader state was evicted while the transcript cache entry remains', async () => {
    await withTempHome(async (homeDir) => {
      const projectDir = join(homeDir, '.claude', 'projects', '-Users-demo-project')
      const transcriptPath = join(projectDir, 'sess-local-1.jsonl')
      const firstContent =
        '{"type":"user","isMeta":false,"gitBranch":"main","version":"2.1.241","timestamp":"2026-08-23T21:48:12.177Z"}\n'
      await mkdir(projectDir, { recursive: true })
      await writeFile(transcriptPath, firstContent, 'utf8')

      const service = new CacheProbeSessionTranscriptService({ homeDir })
      const session = createSession()
      const firstTranscript = await resolveEnrichedTranscript({ homeDir, service, session })
      expect(firstTranscript).toEqual(resolveExpectedTranscript({ content: firstContent }))

      // Evicting the reader's state clears its cursor while the consumer
      // cache keeps the parse state: the next read resets (no cursor, fresh
      // fold from byte zero), so the result is the full-file parse instead
      // of the appended lines folded onto the cached parse state.
      await evictTailReaderState({ dirPath: projectDir, reader: service.readTailReader() })
      const appendedLine =
        '{"type":"assistant","message":{"id":"msg_ev","model":"glm-5.3","usage":{"input_tokens":9,"output_tokens":3}},"timestamp":"2026-08-23T22:40:00.000Z"}\n'
      await appendFile(transcriptPath, appendedLine, 'utf8')
      const evictedTranscript = await resolveEnrichedTranscript({ homeDir, service, session })

      expect(evictedTranscript).toEqual(resolveExpectedTranscript({ content: `${firstContent}${appendedLine}` }))
    })
  })
})
