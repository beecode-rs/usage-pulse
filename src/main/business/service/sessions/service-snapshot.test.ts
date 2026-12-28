// Supplements: the local merge seams of _SessionsService._fetchSnapshot that
// the per-service contract yamls cannot reach through the harness hooks:
// - the claude + opencode merge behind listSessions, sorted with the
//   claude-code group before the opencode group by the provider tiebreak
// - the safe deterministic default of the openCodeSessions hook: with no stub
//   set the snapshot resolves with claude sessions only, never falling through
//   to the real SessionsOpenCodeQueryService and the developer's live daemon
// - the claude query failure still rejecting the snapshot even when opencode
//   has sessions (claude error wins, opencode is best-effort)
// - the machine hostname stamped on every local session (stubbed on the osUtil
//   reader, so the tests read neither the real hostname nor depend on it):
//   read once per app run, pid-less opencode sessions included, and omitted
//   when the read yields nothing

import { describe, expect, it, vi } from 'vitest'

import { SessionsServiceContractHarness } from '#src/main/business/service/sessions/__tests__/_service-singleton-contract-harness'
import { osUtil } from '#src/main/util/os-util'
import { SessionProviderMapper } from '#src/shared/business/enum/session-provider-mapper-enum'
import { SessionStatusMapper } from '#src/shared/business/enum/session-status-mapper-enum'
import { type SessionInfo } from '#src/shared/business/model/session-model'

const claudeAgentsStdout = JSON.stringify([
  {
    cwd: '/w',
    kind: 'main',
    name: 'claude-zeta',
    pid: 4242,
    sessionId: 'cc-zeta',
    startedAt: 2,
    status: SessionStatusMapper.BUSY,
  },
  {
    cwd: '/w',
    kind: 'main',
    name: 'claude-alpha',
    pid: 4243,
    sessionId: 'cc-alpha',
    startedAt: 1,
    status: SessionStatusMapper.IDLE,
  },
])

const openCodeSession = (params: { name: string; sessionId: string }): SessionInfo => {
  return {
    cwd: '/w',
    kind: '',
    name: params.name,
    provider: SessionProviderMapper.OPENCODE,
    sessionId: params.sessionId,
    startedAt: 3,
    status: SessionStatusMapper.IDLE,
  }
}

const resolveSessionIds = (sessions: SessionInfo[]): string[] => {
  return sessions.map((session) => {
    return session.sessionId
  })
}

const resolveMachineHostnames = (sessions: SessionInfo[]): (string | undefined)[] => {
  return sessions.map((session) => {
    return session.machineHostname
  })
}

const localMachineHostname = 'macbook-pro.local'
const hostnamesOfEverySession = [localMachineHostname, localMachineHostname, localMachineHostname]

const createMergedLocalSessionsService = (): SessionsServiceContractHarness => {
  const service = new SessionsServiceContractHarness()
  service.macOsAgentsQueryStdout = claudeAgentsStdout
  service.openCodeSessions = [openCodeSession({ name: 'opencode-beta', sessionId: 'op-beta' })]

  return service
}

describe('SessionsService local snapshot merge [contract supplement]', () => {
  it('merges claude and opencode sessions sorted by provider then name', async () => {
    const service = new SessionsServiceContractHarness()
    service.macOsAgentsQueryStdout = claudeAgentsStdout
    service.openCodeSessions = [openCodeSession({ name: 'opencode-beta', sessionId: 'op-beta' })]

    const snapshot = await service.listSessions()

    expect(snapshot.errorMessage).toBeUndefined()
    expect(resolveSessionIds(snapshot.sessions)).toEqual(['cc-alpha', 'cc-zeta', 'op-beta'])
    expect(snapshot.sessions.map((session) => session.provider)).toEqual([
      SessionProviderMapper.CLAUDE_CODE,
      SessionProviderMapper.CLAUDE_CODE,
      SessionProviderMapper.OPENCODE,
    ])
  })

  it('resolves with claude sessions only when no opencode stub is set', async () => {
    const service = new SessionsServiceContractHarness()
    service.macOsAgentsQueryStdout = claudeAgentsStdout

    const snapshot = await service.listSessions()

    expect(resolveSessionIds(snapshot.sessions)).toEqual(['cc-alpha', 'cc-zeta'])
  })

  // The claude process behind an opencode session is that same session.
  it('leaves out the claude session whose process opencode started', async () => {
    const service = createMergedLocalSessionsService()
    service.openCodePids = [4243]

    const snapshot = await service.listSessions()

    expect(resolveSessionIds(snapshot.sessions)).toEqual(['cc-zeta', 'op-beta'])
  })

  it('rejects with the claude parser error even when opencode has sessions', async () => {
    const service = new SessionsServiceContractHarness()
    service.macOsAgentsQueryStdout = 'not json'
    service.openCodeSessions = [openCodeSession({ name: 'opencode-beta', sessionId: 'op-beta' })]

    await expect(service.listSessions()).rejects.toThrow("'claude agents --json' printed output that is not valid JSON")
  })

  it('enriches local claude sessions with active subagents and rolls an idle parent up to busy', async () => {
    const service = new SessionsServiceContractHarness()
    service.macOsAgentsQueryStdout = claudeAgentsStdout
    service.claudeSubagentsBySessionId = new Map([
      [
        'cc-alpha',
        {
          metaEntries: [
            {
              agentId: 'a_local_1',
              firstTimestampMs: 10,
              lastTimestampMs: 20,
              metaJson: JSON.stringify({
                agentType: 'Explore',
                description: 'Scan files',
                model: 'claude-sonnet-4-5',
              }),
            },
          ],
          parentEventLines: [],
          sessionId: 'cc-alpha',
        },
      ],
    ])

    const snapshot = await service.listSessions()
    const alpha = snapshot.sessions.find((session) => {
      return session.sessionId === 'cc-alpha'
    })

    expect(alpha?.ownStatus).toBe(SessionStatusMapper.IDLE)
    expect(alpha?.status).toBe(SessionStatusMapper.BUSY)
    expect(alpha?.subagents).toEqual([
      {
        agent: 'Explore',
        model: 'claude-sonnet-4-5',
        name: 'Scan files',
        sessionId: 'a_local_1',
        startedAt: 10,
        status: SessionStatusMapper.BUSY,
        updatedAt: 20,
      },
    ])
  })

  it("stamps this computer's machine hostname on every local session, pid-less opencode sessions included", async () => {
    const hostnameSpy = vi.spyOn(osUtil, 'resolveLocalHostnameIfExists').mockReturnValue(localMachineHostname)

    try {
      const snapshot = await createMergedLocalSessionsService().listSessions()

      expect(snapshot.sessions.map((session) => session.pid)).toEqual([4243, 4242, undefined])
      expect(resolveMachineHostnames(snapshot.sessions)).toEqual(hostnamesOfEverySession)
    } finally {
      hostnameSpy.mockRestore()
    }
  })

  it("reads this computer's machine hostname once per app run", async () => {
    const hostnameSpy = vi.spyOn(osUtil, 'resolveLocalHostnameIfExists').mockReturnValue(localMachineHostname)

    try {
      const service = createMergedLocalSessionsService()
      const firstSnapshot = await service.listSessions()
      const secondSnapshot = await service.listSessions()

      expect(hostnameSpy).toHaveBeenCalledTimes(1)
      expect(resolveMachineHostnames(firstSnapshot.sessions)).toEqual(hostnamesOfEverySession)
      expect(resolveMachineHostnames(secondSnapshot.sessions)).toEqual(hostnamesOfEverySession)
    } finally {
      hostnameSpy.mockRestore()
    }
  })

  it("omits the machine hostname when this computer's hostname is unknown", async () => {
    const hostnameSpy = vi.spyOn(osUtil, 'resolveLocalHostnameIfExists').mockReturnValue(undefined)

    try {
      const snapshot = await createMergedLocalSessionsService().listSessions()

      expect(resolveSessionIds(snapshot.sessions)).toEqual(['cc-alpha', 'cc-zeta', 'op-beta'])
      snapshot.sessions.forEach((session) => {
        expect(session).not.toHaveProperty('machineHostname')
      })
    } finally {
      hostnameSpy.mockRestore()
    }
  })
})
