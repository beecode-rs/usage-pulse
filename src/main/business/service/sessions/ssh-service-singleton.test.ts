// Supplements: the per-host merge seams of _SessionsSshService._fetchHostResult
// that no contract yaml reaches: the claude and opencode ssh execs run through
// the real execFile path (a fake ssh binary prepended to PATH inspects its last
// argv element — the remote command — and answers the claude agents query or
// the opencode envelope), and the merged host result surfaces each provider's
// ssh failure while merging whatever succeeded. The same fake ssh answers the
// remote interrupt command (opencode api session.interrupt), so the interrupt
// flow is covered end to end: the success path, the host failure that reaches
// the caller as a wrapped message, and the two guards that reject before ssh
// runs (a session id with shell characters, an unusable host url). Fresh
// service instances per test bypass the per-host result cache.

import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { _SessionsSshService } from '#src/main/business/service/sessions/ssh-service-singleton'
import { constant } from '#src/main/util/constant'
import { osUtil } from '#src/main/util/os-util'
import { OS } from '#src/shared/business/enum/os-enum'
import { SessionProviderMapper } from '#src/shared/business/enum/session-provider-mapper-enum'
import { type SessionInfo } from '#src/shared/business/model/session-model'
import { type SshHostConfig } from '#src/shared/business/model/settings-model'

const fakeSshScript = `#!/bin/sh
for remoteCommand in "$@"; do :; done
case "$remoteCommand" in
  *"claude agents"*)
    if [ -n "$USAGE_PULSE_SSH_CLAUDE_FAILURE" ]; then
      printf '%s\\n' 'fake ssh: claude agents exec failed' >&2
      exit 1
    fi
    if [ -n "$USAGE_PULSE_SSH_CLAUDE_SUBAGENTS" ]; then
      printf '%s\\n' '[{"cwd":"/remote","kind":"interactive","name":"Long-lived sleeping subagents","pid":7,"sessionId":"cc-remote","startedAt":1797166998848,"status":"busy"}]'
      printf '\\n${constant.sessions.ssh.claudeSubagentsEnvelopeMarker}\\n'
      printf '${constant.sessions.ssh.claudeSubagentsSessionMarker}\\tcc-remote\\n'
      printf '${constant.sessions.ssh.claudeSubagentsMetaMarker}\\taaf0c73450e0b2a16\\t2026-12-13T13:05:18.067Z\\t2026-12-13T13:05:31.246Z\\tGLM-5.3\\n'
      printf '%s\\n' '{"agentType":"claude","description":"Sleep for one hour","finished":true,"model":"GLM-5.3[1m]","toolUseId":"call_1"}'
      printf '${constant.sessions.ssh.claudeSubagentsEventsMarker}\\n'
      printf '%s\\n' '{"type":"assistant","timestamp":"2026-12-13T13:05:18.064Z","message":{"content":[{"type":"tool_use","id":"call_1","name":"Agent","input":{"description":"Sleep for one hour","subagent_type":"claude"}}]}}'
      printf '%s\\n' '{"type":"user","timestamp":"2026-12-13T13:05:18.070Z","message":{"content":[{"type":"tool_result","tool_use_id":"call_1","content":"ok"}]},"toolUseResult":{"isAsync":true,"status":"async_launched","agentId":"aaf0c73450e0b2a16"}}'
      printf '%s\\n' '{"type":"queue-operation","operation":"enqueue","timestamp":"2026-12-13T13:05:31.254Z","content":"<task-notification>\\n<task-id>aaf0c73450e0b2a16</task-id>\\n<status>completed</status>\\n<summary>Agent \\"Sleep for one hour\\" is waiting on its own background work</summary>\\n</task-notification>"}'
      exit 0
    fi
    printf '%s\\n' '[{"cwd":"/remote","kind":"main","name":"claude-remote","pid":7,"sessionId":"cc-remote","startedAt":1,"status":"idle"}]'
    exit 0
    ;;
  *"session.interrupt"*)
    if [ -n "$USAGE_PULSE_SSH_INTERRUPT_FAILURE" ]; then
      printf '%s\\n' 'fake ssh: interrupt exec failed' >&2
      exit 1
    fi
    exit 0
    ;;
  *opencode*)
    if [ -n "$USAGE_PULSE_SSH_OPENCODE_FAILURE" ]; then
      printf '%s\\n' 'fake ssh: opencode exec failed' >&2
      exit 1
    fi
    printf '%s\\n' '{"data":[{"id":"ses_op_remote","location":{"directory":"/remote-op"},"model":{"id":"glm-5.3"},"time":{"created":2,"updated":3},"title":"opencode-remote","tokens":{"cache":{"read":0,"write":0},"input":10,"output":0,"reasoning":0}}]}'
    printf '\\n${constant.sessions.ssh.openCodeEnvelopeMarker}\\n'
    printf '%s\\n' '{"data":{"ses_op_remote":{"type":"running"}}}'
    printf '\\n${constant.sessions.ssh.openCodeEnvelopeMarker}\\n'
    printf '%s\\n' '[{"data":[]}]'
    printf '\\n${constant.sessions.ssh.openCodeEnvelopeMarker}\\n'
    printf '%s\\n' '[]'
    printf '\\n${constant.sessions.ssh.openCodeEnvelopeMarker}\\n'
    printf '%s\\n' '/remote-op'
    exit 0
    ;;
esac
exit 0
`

const sshHostFixture: SshHostConfig = {
  id: 'host-1',
  isEnabled: true,
  url: 'ssh://box',
}

const claudeFailureMessage = "connecting to 'ssh://box' failed: fake ssh: claude agents exec failed"
const interruptFailureMessage =
  "stopping the OpenCode session 'ses_op_remote' on 'ssh://box' failed: fake ssh: interrupt exec failed"
const invalidSessionIdMessage = 'the session id does not look like an OpenCode session id'
const openCodeFailureMessage = "opencode query on 'ssh://box' failed: fake ssh: opencode exec failed"

const resolveSessionIds = (sessions: SessionInfo[]): string[] => {
  return sessions.map((session) => {
    return session.sessionId
  })
}

const installSshShims = async () => {
  const binDir = await mkdtemp(join(tmpdir(), 'usage-pulse-ssh-bin-'))
  const originalPath = process.env.PATH
  const originalClaudeFailure = process.env.USAGE_PULSE_SSH_CLAUDE_FAILURE
  const originalClaudeSubagents = process.env.USAGE_PULSE_SSH_CLAUDE_SUBAGENTS
  const originalInterruptFailure = process.env.USAGE_PULSE_SSH_INTERRUPT_FAILURE
  const originalOpencodeFailure = process.env.USAGE_PULSE_SSH_OPENCODE_FAILURE

  await writeFile(join(binDir, 'ssh'), fakeSshScript, 'utf8')
  await chmod(join(binDir, 'ssh'), 0o755)
  process.env.PATH = `${binDir}${delimiter}${originalPath}`
  delete process.env.USAGE_PULSE_SSH_CLAUDE_FAILURE
  delete process.env.USAGE_PULSE_SSH_CLAUDE_SUBAGENTS
  delete process.env.USAGE_PULSE_SSH_INTERRUPT_FAILURE
  delete process.env.USAGE_PULSE_SSH_OPENCODE_FAILURE

  return {
    restoreEnvironment: async () => {
      if (originalClaudeFailure === undefined) {
        delete process.env.USAGE_PULSE_SSH_CLAUDE_FAILURE
      } else {
        process.env.USAGE_PULSE_SSH_CLAUDE_FAILURE = originalClaudeFailure
      }

      if (originalClaudeSubagents === undefined) {
        delete process.env.USAGE_PULSE_SSH_CLAUDE_SUBAGENTS
      } else {
        process.env.USAGE_PULSE_SSH_CLAUDE_SUBAGENTS = originalClaudeSubagents
      }

      if (originalInterruptFailure === undefined) {
        delete process.env.USAGE_PULSE_SSH_INTERRUPT_FAILURE
      } else {
        process.env.USAGE_PULSE_SSH_INTERRUPT_FAILURE = originalInterruptFailure
      }

      if (originalOpencodeFailure === undefined) {
        delete process.env.USAGE_PULSE_SSH_OPENCODE_FAILURE
      } else {
        process.env.USAGE_PULSE_SSH_OPENCODE_FAILURE = originalOpencodeFailure
      }

      process.env.PATH = originalPath
      await rm(binDir, { force: true, recursive: true })
    },
    setClaudeFailure: () => {
      process.env.USAGE_PULSE_SSH_CLAUDE_FAILURE = 'true'
    },
    setClaudeSubagents: () => {
      process.env.USAGE_PULSE_SSH_CLAUDE_SUBAGENTS = 'true'
    },
    setInterruptFailure: () => {
      process.env.USAGE_PULSE_SSH_INTERRUPT_FAILURE = 'true'
    },
    setOpencodeFailure: () => {
      process.env.USAGE_PULSE_SSH_OPENCODE_FAILURE = 'true'
    },
  }
}

const listMergedSessions = async (): Promise<{
  errorMessage: string | undefined
  sessions: SessionInfo[]
  unreachableHostCount: number
}> => {
  const service = new _SessionsSshService()
  const remoteResults = await service.listRemoteSessions({ hosts: [sshHostFixture] })
  const mergedSnapshot = service.mergeSessionSnapshots({
    localSnapshot: { fetchedAt: 0, sessions: [], unreachableHosts: [] },
    remoteResults,
  })

  return {
    errorMessage: remoteResults[0]?.errorMessage,
    sessions: mergedSnapshot.sessions,
    unreachableHostCount: mergedSnapshot.unreachableHosts.length,
  }
}

describe('sessions ssh remote command', () => {
  it('requests the first hundred sessions from the remote daemon', () => {
    expect(constant.sessions.ssh.remoteOpenCodeSessionsCommand).toContain('opencode api GET "/api/session?limit=100"')
  })

  it('interrupts a remote session through the opencode api operation by session id', () => {
    expect(constant.sessions.ssh.remoteOpenCodeInterruptCommand).toContain(
      'opencode api session.interrupt --param "sessionID=__USAGE_PULSE_OPENCODE_SESSION_ID__"',
    )
  })

  it('collects remote claude agents and appends the subagents envelope marker', () => {
    expect(constant.sessions.ssh.remoteAgentsCommand).toContain('claude agents --json')
    expect(constant.sessions.ssh.remoteAgentsCommand).toContain(constant.sessions.ssh.claudeSubagentsEnvelopeMarker)
  })
})

describe.skipIf(osUtil.resolvePlatform() === OS.WINDOWS)(
  '_SessionsSshService merge seams [contract supplement]',
  () => {
    it('merges remote claude and opencode sessions with host tagging', async () => {
      const shim = await installSshShims()

      try {
        const merged = await listMergedSessions()

        expect(merged.errorMessage).toBeUndefined()
        expect(merged.unreachableHostCount).toBe(0)
        expect(resolveSessionIds(merged.sessions)).toEqual(['cc-remote', 'ses_op_remote'])
        expect(merged.sessions.map((session) => session.provider)).toEqual([
          SessionProviderMapper.CLAUDE_CODE,
          SessionProviderMapper.OPENCODE,
        ])
        expect(
          merged.sessions.every((session) => session.hostId === 'host-1' && session.hostLabel === 'ssh://box'),
        ).toBe(true)
      } finally {
        await shim.restoreEnvironment()
      }
    })

    it('keeps the claude failure message while still merging opencode sessions', async () => {
      const shim = await installSshShims()

      try {
        shim.setClaudeFailure()

        const merged = await listMergedSessions()

        expect(merged.errorMessage).toBe(claudeFailureMessage)
        expect(merged.unreachableHostCount).toBe(1)
        expect(resolveSessionIds(merged.sessions)).toEqual(['ses_op_remote'])
        expect(merged.sessions[0]?.hostId).toBe('host-1')
      } finally {
        await shim.restoreEnvironment()
      }
    })

    it('reports the opencode failure while still merging claude sessions', async () => {
      const shim = await installSshShims()

      try {
        shim.setOpencodeFailure()

        const merged = await listMergedSessions()

        expect(merged.errorMessage).toBe(openCodeFailureMessage)
        expect(merged.unreachableHostCount).toBe(1)
        expect(resolveSessionIds(merged.sessions)).toEqual(['cc-remote'])
      } finally {
        await shim.restoreEnvironment()
      }
    })

    it('reports the host unreachable with no sessions when both execs fail', async () => {
      const shim = await installSshShims()

      try {
        shim.setClaudeFailure()
        shim.setOpencodeFailure()

        const merged = await listMergedSessions()

        expect(merged.errorMessage).toBe(`${claudeFailureMessage}; ${openCodeFailureMessage}`)
        expect(merged.unreachableHostCount).toBe(1)
        expect(merged.sessions).toEqual([])
      } finally {
        await shim.restoreEnvironment()
      }
    })

    it('attaches remote claude subagents from the ssh envelope while preserving host tagging', async () => {
      const shim = await installSshShims()

      try {
        shim.setClaudeSubagents()

        const merged = await listMergedSessions()
        const claudeSession = merged.sessions.find((session) => {
          return session.provider === SessionProviderMapper.CLAUDE_CODE
        })

        expect(merged.errorMessage).toBeUndefined()
        expect(claudeSession?.hostId).toBe('host-1')
        expect(claudeSession?.hostLabel).toBe('ssh://box')
        expect(claudeSession?.subagents).toEqual([
          {
            agent: 'claude',
            model: 'GLM-5.3[1m]',
            name: 'Sleep for one hour',
            sessionId: 'aaf0c73450e0b2a16',
            startedAt: Date.parse('2026-12-13T13:05:18.064Z'),
            status: 'busy',
            updatedAt: Date.parse('2026-12-13T13:05:31.254Z'),
          },
        ])
      } finally {
        await shim.restoreEnvironment()
      }
    })
  },
)

describe.skipIf(osUtil.resolvePlatform() === OS.WINDOWS)(
  '_SessionsSshService interruptSession [contract supplement]',
  () => {
    it('runs the remote interrupt command for the session on the host', async () => {
      const shim = await installSshShims()

      try {
        const service = new _SessionsSshService()

        await expect(
          service.interruptSession({ host: sshHostFixture, sessionId: 'ses_op_remote' }),
        ).resolves.toBeUndefined()
      } finally {
        await shim.restoreEnvironment()
      }
    })

    it('wraps the ssh failure with the session and the host', async () => {
      const shim = await installSshShims()

      try {
        shim.setInterruptFailure()
        const service = new _SessionsSshService()

        await expect(service.interruptSession({ host: sshHostFixture, sessionId: 'ses_op_remote' })).rejects.toThrow(
          interruptFailureMessage,
        )
      } finally {
        await shim.restoreEnvironment()
      }
    })

    it('rejects a session id with shell characters before ssh runs', async () => {
      const shim = await installSshShims()

      try {
        const service = new _SessionsSshService()

        await expect(
          service.interruptSession({ host: sshHostFixture, sessionId: 'ses_op_remote"; exit 1; echo "' }),
        ).rejects.toThrow(invalidSessionIdMessage)
      } finally {
        await shim.restoreEnvironment()
      }
    })

    it('rejects a host url that does not parse before ssh runs', async () => {
      const shim = await installSshShims()

      try {
        const service = new _SessionsSshService()

        await expect(
          service.interruptSession({ host: { ...sshHostFixture, url: '@box' }, sessionId: 'ses_op_remote' }),
        ).rejects.toThrow("'@box' is not a valid ssh host url")
      } finally {
        await shim.restoreEnvironment()
      }
    })
  },
)
