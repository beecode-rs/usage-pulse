import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'

import { constant } from '#src/main/util/constant'
import { type SessionInfo } from '#src/shared/business/model/session-model'

const claudeSessionRegistrySchema = z.object({ entrypoint: z.string() })

export class SessionsClaudeEntrypointQueryService {
  protected readonly _homeDir: string

  constructor(params: { homeDir?: string } = { homeDir: homedir() }) {
    const { homeDir } = params
    this._homeDir = homeDir ?? homedir()
  }

  // OpenCode runs its Anthropic sessions through a Claude Code process, which
  // 'claude agents --json' lists like any other session. Only the per-process
  // registry file names the program that started it.
  async fetchOpenCodePids(params: { sessions: SessionInfo[] }): Promise<Set<number>> {
    const { sessions } = params
    const pids = await Promise.all(
      sessions.map(async ({ pid }) => {
        if (pid === undefined || !(await this._isStartedByOpenCode({ pid }))) {
          return []
        }

        return [pid]
      }),
    )

    return new Set(pids.flat())
  }

  protected async _isStartedByOpenCode(params: { pid: number }): Promise<boolean> {
    const { pid } = params

    try {
      const registryText = await readFile(join(this._homeDir, '.claude', 'sessions', `${String(pid)}.json`), 'utf8')
      const { entrypoint } = claudeSessionRegistrySchema.parse(JSON.parse(registryText))

      return entrypoint === constant.sessions.claudeQuery.openCodeEntrypoint
    } catch {
      return false
    }
  }
}
