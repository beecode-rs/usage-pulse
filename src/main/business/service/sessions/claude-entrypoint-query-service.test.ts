// Covers what a contract yaml cannot stage: the per-process registry files of
// SessionsClaudeEntrypointQueryService under a temporary ~/.claude/sessions,
// and the fallback that keeps a session visible when its file cannot tell.

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { SessionsClaudeEntrypointQueryService } from '#src/main/business/service/sessions/claude-entrypoint-query-service'
import { SessionProviderMapper } from '#src/shared/business/enum/session-provider-mapper-enum'
import { SessionStatusMapper } from '#src/shared/business/enum/session-status-mapper-enum'
import { type SessionInfo } from '#src/shared/business/model/session-model'

const createSession = (params: { pid?: number }): SessionInfo => {
  const { pid } = params

  return {
    cwd: '/w',
    kind: 'interactive',
    name: 'Demo session',
    pid,
    provider: SessionProviderMapper.CLAUDE_CODE,
    sessionId: `sess-${String(pid)}`,
    startedAt: 1,
    status: SessionStatusMapper.IDLE,
  }
}

const fetchPidsWithRegistry = async (params: {
  registryTextByPid: Record<string, string>
  sessions: SessionInfo[]
}): Promise<Set<number>> => {
  const { registryTextByPid, sessions } = params
  const homeDir = await mkdtemp(join(tmpdir(), 'usage-pulse-claude-entrypoint-'))
  const registryDir = join(homeDir, '.claude', 'sessions')

  try {
    await mkdir(registryDir, { recursive: true })
    await Promise.all(
      Object.entries(registryTextByPid).map(([pid, text]) => {
        return writeFile(join(registryDir, `${pid}.json`), text, 'utf8')
      }),
    )

    return await new SessionsClaudeEntrypointQueryService({ homeDir }).fetchOpenCodePids({ sessions })
  } finally {
    await rm(homeDir, { force: true, recursive: true })
  }
}

describe('SessionsClaudeEntrypointQueryService', () => {
  it('returns only the listed pids whose registry file names opencode as the entrypoint', async () => {
    const pids = await fetchPidsWithRegistry({
      registryTextByPid: {
        '1': '{"pid":1,"entrypoint":"opencode"}',
        '2': '{"pid":2,"entrypoint":"claude-vscode"}',
        '3': '{"pid":3,"entrypoint":"opencode"}',
      },
      sessions: [createSession({ pid: 1 }), createSession({ pid: 2 })],
    })

    expect(pids).toEqual(new Set([1]))
  })

  it('leaves out a session with a missing, broken or entrypoint-less registry file, or without a pid', async () => {
    const pids = await fetchPidsWithRegistry({
      registryTextByPid: { '1': '{"pid":1', '2': '{"pid":2}' },
      sessions: [createSession({ pid: 1 }), createSession({ pid: 2 }), createSession({ pid: 3 }), createSession({})],
    })

    expect(pids).toEqual(new Set())
  })
})
