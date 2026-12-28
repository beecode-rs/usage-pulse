// Supplements: the per-host merge seams of _SessionsSshService._fetchHostResult
// that no contract yaml reaches: the claude and opencode ssh execs run through
// the real execFile path (a fake ssh binary prepended to PATH inspects its last
// argv element — the remote command — and answers the claude agents query or
// the opencode envelope), and the merged host result surfaces each provider's
// ssh failure while merging whatever succeeded. The same fake ssh answers the
// remote hostname command with `remote-` and the destination it was called
// for (`remote-box` for `ssh://box`), so two hosts answer differently; it
// fails, prints an empty line, or prints a banner line and a blank line
// before the hostname instead when USAGE_PULSE_SSH_HOSTNAME_MODE is `fail`,
// `empty` or `banner`. The merge seams therefore also pin the machine
// hostname stamped next to the host tagging: taken as the last non-empty
// line of what the host printed, read once per host with its own timeout
// and kept for the rest of the app run while the host stays configured,
// each configured host stamped with its own hostname and never another's
// while a local session keeps the one this computer stamped on it, pid-less
// opencode sessions included, omitted without failing the poll when the
// read fails or prints nothing (the sessions still tagged with their host
// and the host left out of the unreachable ones), read again on a later
// fetch after a failed read, when a host url changes under the same host id
// or when a host that was gone is configured again. The same fake ssh
// answers the remote interrupt command (opencode
// api session.interrupt), so the interrupt flow is covered end to end: the
// success path, the host failure that reaches the caller as a wrapped
// message, and the two guards that reject before ssh runs (a session id with
// shell characters, an unusable host url). The fake
// ssh also records its argv (one blank-line separated group per invocation,
// guarded by a mkdir lock so concurrent invocations cannot interleave)
// when USAGE_PULSE_SSH_DUMP_ARGS points at a file, which pins the control
// multiplexing args: the ServerAlive and Control options on the non-Windows
// path, the stable hashed ControlPath per target, the -O exit invocation once
// per recorded path (failures swallowed, the map cleared after), the socket
// path limit guard (an over-long path omits the Control options and records
// nothing, a 103-byte path stays within the macOS limit), the reserved
// character guard (a double quote, a percent sign or a dollar brace in the
// path omits the Control options), the 0700 directory mode, the fallbacks
// that omit the Control options when the socket directory cannot be created or
// is a regular file, and the windows platform path with no Control options at
// all. Every service instance pins the control-socket directory to a temp
// dir, so the ControlMaster args resolve without the real app data directory.
// Fresh service instances per test bypass the per-host result cache.
//
// The fake ssh takes any argument, so it cannot see a ControlPath value that
// ssh rejects or reads differently. The whitespace case is therefore proven
// against the real ssh binary, which parses, expands and prints its effective
// configuration on a config dump (ssh -G) without connecting: the ControlPath
// value is double-quoted, because ssh reads every -o value as an ssh_config
// line and an unquoted space splits it into extra arguments (the macOS app
// data dir is "~/Library/Application Support/<app>", so every macOS control
// socket path carries one). A path with a reserved character drops the
// Control options before ssh is involved, because a double quote cannot be
// quoted, a percent sign opens a token expansion (an unknown one is fatal, a
// known one moves the socket) and "${" opens an environment expansion; the
// fake ssh recording is enough to pin that. The config dump is skipped where
// no real ssh is on the PATH the process started with.

import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it, vi } from 'vitest'

import { _SessionsSshService, type SshTarget } from '#src/main/business/service/sessions/ssh-service-singleton'
import { constant } from '#src/main/util/constant'
import { osUtil } from '#src/main/util/os-util'
import { OS } from '#src/shared/business/enum/os-enum'
import { SessionProviderMapper } from '#src/shared/business/enum/session-provider-mapper-enum'
import { SessionStatusMapper } from '#src/shared/business/enum/session-status-mapper-enum'
import { type SessionInfo, type SessionSnapshot } from '#src/shared/business/model/session-model'
import { type SshHostConfig } from '#src/shared/business/model/settings-model'

const fakeSshScript = `#!/bin/sh
destination=''
remoteCommand=''
for sshArg in "$@"; do
  destination="$remoteCommand"
  remoteCommand="$sshArg"
done
if [ -n "$USAGE_PULSE_SSH_DUMP_ARGS" ]; then
  dumpLockDir="$USAGE_PULSE_SSH_DUMP_ARGS.lock"
  while ! mkdir "$dumpLockDir" 2>/dev/null; do
    sleep 0.01
  done
  dumpGroup=""
  for sshArg in "$@"; do
    dumpGroup="$dumpGroup$sshArg
"
  done
  dumpGroup="$dumpGroup
"
  printf '%s' "$dumpGroup" >> "$USAGE_PULSE_SSH_DUMP_ARGS"
  rmdir "$dumpLockDir"
fi
case " $* " in
  *" -O exit "*)
    if [ -n "$USAGE_PULSE_SSH_CONTROL_EXIT_FAILURE" ]; then
      printf '%s\\n' 'fake ssh: control exit failed' >&2
      exit 1
    fi
    exit 0
    ;;
esac
case "$remoteCommand" in
  hostname)
    if [ "$USAGE_PULSE_SSH_HOSTNAME_MODE" = "fail" ]; then
      printf '%s\\n' 'fake ssh: hostname exec failed' >&2
      exit 1
    fi
    if [ "$USAGE_PULSE_SSH_HOSTNAME_MODE" = "empty" ]; then
      printf '%s\\n' ''
      exit 0
    fi
    if [ "$USAGE_PULSE_SSH_HOSTNAME_MODE" = "banner" ]; then
      printf '%s\\n' 'Welcome to the build box' '' "remote-$destination"
      exit 0
    fi
    printf '%s\\n' "remote-$destination"
    exit 0
    ;;
  *"claude agents"*)
    if [ -n "$USAGE_PULSE_SSH_CLAUDE_FAILURE" ]; then
      printf '%s\\n' 'fake ssh: claude agents exec failed' >&2
      exit 1
    fi
    if [ -n "$USAGE_PULSE_SSH_CLAUDE_SUBAGENTS" ]; then
      printf '%s\\n' '[{"cwd":"/remote","kind":"interactive","name":"Long-lived sleeping subagents","pid":7,"sessionId":"cc-remote","startedAt":1797166998848,"status":"busy"},{"cwd":"/remote-op","kind":"interactive","name":"opencode-remote","pid":8,"sessionId":"cc-shadow","startedAt":1797166998849,"status":"busy"}]'
      printf '\\n${constant.sessions.ssh.claudeSubagentsEnvelopeMarker}\\n'
      printf '${constant.sessions.ssh.claudeOpenCodePidMarker}\\t8\\n'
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

const otherHostFixture: SshHostConfig = {
  id: 'host-2',
  isEnabled: true,
  url: 'ssh://other-box',
}

// Read before any shim prepends the fake ssh, so a config dump reaches the
// real ssh binary the developer or the CI runner has.
const loadTimePath = process.env.PATH ?? ''
const execFileAsync = promisify(execFile)
const isRealSshInstalled = loadTimePath.split(delimiter).some((directory) => {
  return existsSync(join(directory, 'ssh'))
})

let testControlSocketDir = ''

// Feeds arguments to the real ssh binary the way a command does, as options
// in front of the destination, and returns the effective configuration it
// prints. A value ssh cannot parse or expand makes the call reject.
const dumpRealSshConfig = async (params: { args: string[] }): Promise<string> => {
  const { args } = params
  const { stdout } = await execFileAsync('ssh', ['-G', '-F', '/dev/null', ...args], {
    env: { ...process.env, PATH: loadTimePath },
  })

  return stdout
}

class TempControlSocketDirSessionsSshService extends _SessionsSshService {
  protected override _resolveControlSocketDir(): string {
    return testControlSocketDir
  }
}

// Records the command and timeout of every ssh invocation the service makes,
// so a test can count how often a host was asked for its machine hostname and
// insist on the timeout each of those reads ran with.
class RemoteCommandRecordingSessionsSshService extends TempControlSocketDirSessionsSshService {
  readonly remoteCommands: { command: string; timeoutMs: number }[] = []

  protected override _execSshCommand(params: {
    command: string
    target: SshTarget
    timeoutMs: number
  }): Promise<string> {
    this.remoteCommands.push({ command: params.command, timeoutMs: params.timeoutMs })

    return super._execSshCommand(params)
  }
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

const resolveMachineHostnames = (sessions: SessionInfo[]): (string | undefined)[] => {
  return sessions.map((session) => {
    return session.machineHostname
  })
}

const hostnameOfBox = 'remote-box'
const hostnameOfOtherBox = 'remote-other-box'
const localMachineHostname = 'macbook-pro.local'

const localSessionFixture: SessionInfo = {
  cwd: '/local',
  kind: 'main',
  machineHostname: localMachineHostname,
  name: 'claude-local',
  pid: 4242,
  provider: SessionProviderMapper.CLAUDE_CODE,
  sessionId: 'cc-local',
  startedAt: 2,
  status: SessionStatusMapper.IDLE,
}

type SessionHostStamp = {
  hostId: string | undefined
  hostLabel: string | undefined
  machineHostname: string | undefined
}

// Pairs every session with the host it was tagged with and the machine
// hostname stamped on it, local sessions first and then by host id, so a test
// can insist that no session carries the hostname of another machine.
const resolveHostStamps = (sessions: SessionInfo[]): SessionHostStamp[] => {
  return sessions
    .map((session) => {
      return {
        hostId: session.hostId,
        hostLabel: session.hostLabel,
        machineHostname: session.machineHostname,
      }
    })
    .sort((left, right) => {
      return (left.hostId ?? '').localeCompare(right.hostId ?? '')
    })
}

const resolveHostnameCommands = (service: RemoteCommandRecordingSessionsSshService): { timeoutMs: number }[] => {
  return service.remoteCommands.filter((remoteCommand) => {
    return remoteCommand.command === constant.sessions.ssh.remoteHostnameCommand
  })
}

const resolveHostnameCommandCount = (service: RemoteCommandRecordingSessionsSshService): number => {
  return resolveHostnameCommands(service).length
}

const expectNoMachineHostname = (sessions: SessionInfo[]): void => {
  sessions.forEach((session) => {
    expect(session).not.toHaveProperty('machineHostname')
  })
}

const installSshShims = async () => {
  const binDir = await mkdtemp(join(tmpdir(), 'usage-pulse-ssh-bin-'))
  const controlSocketDir = await mkdtemp(join(tmpdir(), 'usage-pulse-ssh-control-'))
  const originalPath = process.env.PATH
  const originalClaudeFailure = process.env.USAGE_PULSE_SSH_CLAUDE_FAILURE
  const originalClaudeSubagents = process.env.USAGE_PULSE_SSH_CLAUDE_SUBAGENTS
  const originalControlExitFailure = process.env.USAGE_PULSE_SSH_CONTROL_EXIT_FAILURE
  const originalHostnameMode = process.env.USAGE_PULSE_SSH_HOSTNAME_MODE
  const originalInterruptFailure = process.env.USAGE_PULSE_SSH_INTERRUPT_FAILURE
  const originalOpencodeFailure = process.env.USAGE_PULSE_SSH_OPENCODE_FAILURE

  await writeFile(join(binDir, 'ssh'), fakeSshScript, 'utf8')
  await chmod(join(binDir, 'ssh'), 0o755)
  process.env.PATH = `${binDir}${delimiter}${originalPath}`
  testControlSocketDir = controlSocketDir
  delete process.env.USAGE_PULSE_SSH_CLAUDE_FAILURE
  delete process.env.USAGE_PULSE_SSH_CLAUDE_SUBAGENTS
  delete process.env.USAGE_PULSE_SSH_CONTROL_EXIT_FAILURE
  delete process.env.USAGE_PULSE_SSH_HOSTNAME_MODE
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

      if (originalControlExitFailure === undefined) {
        delete process.env.USAGE_PULSE_SSH_CONTROL_EXIT_FAILURE
      } else {
        process.env.USAGE_PULSE_SSH_CONTROL_EXIT_FAILURE = originalControlExitFailure
      }

      if (originalHostnameMode === undefined) {
        delete process.env.USAGE_PULSE_SSH_HOSTNAME_MODE
      } else {
        process.env.USAGE_PULSE_SSH_HOSTNAME_MODE = originalHostnameMode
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
      await rm(controlSocketDir, { force: true, recursive: true })
    },
    setClaudeFailure: () => {
      process.env.USAGE_PULSE_SSH_CLAUDE_FAILURE = 'true'
    },
    setClaudeSubagents: () => {
      process.env.USAGE_PULSE_SSH_CLAUDE_SUBAGENTS = 'true'
    },
    setControlExitFailure: () => {
      process.env.USAGE_PULSE_SSH_CONTROL_EXIT_FAILURE = 'true'
    },
    setHostnameMode: (mode: string) => {
      process.env.USAGE_PULSE_SSH_HOSTNAME_MODE = mode
    },
    setInterruptFailure: () => {
      process.env.USAGE_PULSE_SSH_INTERRUPT_FAILURE = 'true'
    },
    setOpencodeFailure: () => {
      process.env.USAGE_PULSE_SSH_OPENCODE_FAILURE = 'true'
    },
  }
}

// Records every fake ssh invocation's argv (one blank-line separated group per
// invocation) so the control master arg and close assertions can inspect what
// the service actually passed to ssh.
const installSshArgRecorder = async (): Promise<{
  dumpPath: string
  restoreEnvironment: () => Promise<void>
}> => {
  const shim = await installSshShims()
  const argsDir = await mkdtemp(join(tmpdir(), 'usage-pulse-ssh-args-'))
  const dumpPath = join(argsDir, 'ssh-args.log')
  process.env.USAGE_PULSE_SSH_DUMP_ARGS = dumpPath

  return {
    dumpPath,
    restoreEnvironment: async () => {
      delete process.env.USAGE_PULSE_SSH_DUMP_ARGS
      await shim.restoreEnvironment()
      await rm(argsDir, { force: true, recursive: true })
    },
  }
}

const listMergedSessions = async (): Promise<{
  errorMessage: string | undefined
  sessions: SessionInfo[]
  unreachableHostCount: number
}> => {
  const service = new TempControlSocketDirSessionsSshService()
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

// Runs one remote fetch and its merge on the given service, so a test can
// fetch several times from one instance and watch what that instance
// remembers about a host id. The fetch skips the per-host result cache unless
// a test asks to use it. The local sessions are the snapshot this computer
// already stamped.
const fetchMergedSnapshot = async (params: {
  hosts: SshHostConfig[]
  isResultCacheSkipped?: boolean
  localSessions?: SessionInfo[]
  service: _SessionsSshService
}): Promise<SessionSnapshot> => {
  const { hosts, isResultCacheSkipped = true, localSessions = [], service } = params
  const remoteResults = await service.listRemoteSessions({ hosts, isCacheSkipped: isResultCacheSkipped })

  return service.mergeSessionSnapshots({
    localSnapshot: { fetchedAt: 0, sessions: localSessions, unreachableHosts: [] },
    remoteResults,
  })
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
        expect(merged.sessions[1]?.pid).toBeUndefined()
        expect(resolveMachineHostnames(merged.sessions)).toEqual(['remote-box', 'remote-box'])
      } finally {
        await shim.restoreEnvironment()
      }
    })

    it('omits the machine hostname while still merging the sessions when the hostname read fails on the host', async () => {
      const shim = await installSshShims()

      try {
        shim.setHostnameMode('fail')

        const merged = await listMergedSessions()

        expect(merged.errorMessage).toBeUndefined()
        expect(merged.unreachableHostCount).toBe(0)
        expect(resolveSessionIds(merged.sessions)).toEqual(['cc-remote', 'ses_op_remote'])
        expect(resolveHostStamps(merged.sessions)).toEqual([
          { hostId: 'host-1', hostLabel: 'ssh://box', machineHostname: undefined },
          { hostId: 'host-1', hostLabel: 'ssh://box', machineHostname: undefined },
        ])
        expectNoMachineHostname(merged.sessions)
      } finally {
        await shim.restoreEnvironment()
      }
    })

    it('omits the machine hostname when the host prints an empty one', async () => {
      const shim = await installSshShims()

      try {
        shim.setHostnameMode('empty')

        const merged = await listMergedSessions()

        expect(merged.errorMessage).toBeUndefined()
        expect(merged.unreachableHostCount).toBe(0)
        expect(resolveSessionIds(merged.sessions)).toEqual(['cc-remote', 'ses_op_remote'])
        expectNoMachineHostname(merged.sessions)
      } finally {
        await shim.restoreEnvironment()
      }
    })

    it('keeps only the hostname when the host shell prints a banner before it', async () => {
      const shim = await installSshShims()

      try {
        shim.setHostnameMode('banner')

        const service = new RemoteCommandRecordingSessionsSshService()
        const firstSnapshot = await fetchMergedSnapshot({ hosts: [sshHostFixture], service })
        const secondSnapshot = await fetchMergedSnapshot({ hosts: [sshHostFixture], service })

        expect(resolveHostnameCommandCount(service)).toBe(1)
        expect(resolveMachineHostnames(firstSnapshot.sessions)).toEqual([hostnameOfBox, hostnameOfBox])
        expect(resolveMachineHostnames(secondSnapshot.sessions)).toEqual([hostnameOfBox, hostnameOfBox])
      } finally {
        await shim.restoreEnvironment()
      }
    })

    it('reads the machine hostname of each host once and keeps it for the rest of the app run', async () => {
      const shim = await installSshShims()

      try {
        const service = new RemoteCommandRecordingSessionsSshService()
        const firstSnapshot = await fetchMergedSnapshot({ hosts: [sshHostFixture, otherHostFixture], service })
        const secondSnapshot = await fetchMergedSnapshot({ hosts: [sshHostFixture, otherHostFixture], service })
        const hostnamesOfBothHosts = [hostnameOfBox, hostnameOfBox, hostnameOfOtherBox, hostnameOfOtherBox]

        expect(resolveHostnameCommandCount(service)).toBe(2)
        expect(resolveHostnameCommands(service).map((remoteCommand) => remoteCommand.timeoutMs)).toEqual([
          constant.sessions.ssh.hostnameQueryTimeoutMs,
          constant.sessions.ssh.hostnameQueryTimeoutMs,
        ])
        expect(resolveMachineHostnames(firstSnapshot.sessions).sort()).toEqual(hostnamesOfBothHosts)
        expect(resolveMachineHostnames(secondSnapshot.sessions).sort()).toEqual(hostnamesOfBothHosts)
      } finally {
        await shim.restoreEnvironment()
      }
    })

    it("gives each configured host its own machine hostname and keeps this computer's on local sessions", async () => {
      const shim = await installSshShims()

      try {
        const snapshot = await fetchMergedSnapshot({
          hosts: [sshHostFixture, otherHostFixture],
          localSessions: [localSessionFixture],
          service: new TempControlSocketDirSessionsSshService(),
        })

        expect(resolveHostStamps(snapshot.sessions)).toEqual([
          { hostId: undefined, hostLabel: undefined, machineHostname: localMachineHostname },
          { hostId: 'host-1', hostLabel: 'ssh://box', machineHostname: hostnameOfBox },
          { hostId: 'host-1', hostLabel: 'ssh://box', machineHostname: hostnameOfBox },
          { hostId: 'host-2', hostLabel: 'ssh://other-box', machineHostname: hostnameOfOtherBox },
          { hostId: 'host-2', hostLabel: 'ssh://other-box', machineHostname: hostnameOfOtherBox },
        ])
      } finally {
        await shim.restoreEnvironment()
      }
    })

    it('reads the machine hostname of a host again on a later fetch after a failed read', async () => {
      const shim = await installSshShims()

      try {
        shim.setHostnameMode('fail')
        const service = new TempControlSocketDirSessionsSshService()
        const failedSnapshot = await fetchMergedSnapshot({ hosts: [sshHostFixture], service })

        shim.setHostnameMode('ok')
        const recoveredSnapshot = await fetchMergedSnapshot({ hosts: [sshHostFixture], service })

        expectNoMachineHostname(failedSnapshot.sessions)
        expect(resolveMachineHostnames(recoveredSnapshot.sessions)).toEqual(['remote-box', 'remote-box'])
      } finally {
        await shim.restoreEnvironment()
      }
    })

    it('reads the machine hostname again when a host url changes under the same host id', async () => {
      const shim = await installSshShims()
      const relocatedHostFixture: SshHostConfig = { ...sshHostFixture, url: 'ssh://other-box' }

      try {
        const service = new RemoteCommandRecordingSessionsSshService()
        const firstSnapshot = await fetchMergedSnapshot({ hosts: [sshHostFixture], service })
        const relocatedSnapshot = await fetchMergedSnapshot({ hosts: [relocatedHostFixture], service })

        expect(resolveHostnameCommandCount(service)).toBe(2)
        expect(resolveMachineHostnames(firstSnapshot.sessions)).toEqual([hostnameOfBox, hostnameOfBox])
        expect(resolveMachineHostnames(relocatedSnapshot.sessions)).toEqual([hostnameOfOtherBox, hostnameOfOtherBox])
      } finally {
        await shim.restoreEnvironment()
      }
    })

    it('forgets the machine hostname of a host with its cached result once the host is no longer configured', async () => {
      const shim = await installSshShims()

      try {
        const service = new RemoteCommandRecordingSessionsSshService()
        await fetchMergedSnapshot({ hosts: [sshHostFixture, otherHostFixture], service })
        await fetchMergedSnapshot({ hosts: [otherHostFixture], service })
        const refetchedSnapshot = await fetchMergedSnapshot({
          hosts: [sshHostFixture, otherHostFixture],
          isResultCacheSkipped: false,
          service,
        })
        const hostnamesOfBothHosts = [hostnameOfBox, hostnameOfBox, hostnameOfOtherBox, hostnameOfOtherBox]

        // Six commands set the two hosts up, two re-read the sessions of
        // host-2 alone (its hostname is remembered), three read host-1 in
        // full again and none touch host-2, whose result is still cached.
        expect(service.remoteCommands).toHaveLength(11)
        expect(resolveHostnameCommandCount(service)).toBe(3)
        expect(resolveMachineHostnames(refetchedSnapshot.sessions).sort()).toEqual(hostnamesOfBothHosts)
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
        // cc-shadow is the claude process behind the opencode session.
        expect(resolveSessionIds(merged.sessions)).toEqual(['cc-remote', 'ses_op_remote'])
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
  '_SessionsSshService control master [contract supplement]',
  () => {
    const resolveSshInvocationGroups = async (params: { dumpPath: string }): Promise<string[][]> => {
      const dump = await readFile(params.dumpPath, 'utf8')

      return dump
        .split('\n\n')
        .map((group) => {
          return group.split('\n').filter((line) => {
            return line !== ''
          })
        })
        .filter((group) => {
          return group.length > 0
        })
    }

    // Returns the socket path inside the ControlPath option, and insists on
    // the double-quoted form ssh needs for a value that carries whitespace.
    const resolveControlPathArg = (params: { args: string[] }): string => {
      const controlPathArg = params.args.find((arg) => {
        return arg.startsWith('ControlPath="')
      })

      if (controlPathArg === undefined || !controlPathArg.endsWith('"')) {
        throw new Error('the ssh invocation carries no double-quoted ControlPath option')
      }

      return controlPathArg.slice('ControlPath="'.length, -1)
    }

    const resolveSortedInvocationStrings = (invocations: string[][]): string[] => {
      return invocations
        .map((args) => {
          return args.join(' ')
        })
        .sort()
    }

    it('passes the keep-alive and control multiplexing options with a stable hashed control path', async () => {
      const recorder = await installSshArgRecorder()

      try {
        const service = new TempControlSocketDirSessionsSshService()
        await service.testHost({ url: 'ssh://box' })
        await service.testHost({ url: 'ssh://box' })
        await service.testHost({ url: 'ssh://other-user@box' })
        await service.testHost({ url: 'ssh://box:2222' })

        const invocationGroups = await resolveSshInvocationGroups({ dumpPath: recorder.dumpPath })
        expect(invocationGroups).toHaveLength(4)

        invocationGroups.forEach((args) => {
          expect(args).toContain('ServerAliveInterval=15')
          expect(args).toContain('ServerAliveCountMax=3')
          expect(args).toContain('ControlMaster=auto')
          expect(args).toContain('ControlPersist=60')
        })

        const controlPathPrefix = `${testControlSocketDir}/up-ssh-`
        const boxControlPath = resolveControlPathArg({ args: invocationGroups[0] ?? [] })
        expect(boxControlPath.startsWith(controlPathPrefix)).toBe(true)
        expect(boxControlPath.slice(controlPathPrefix.length)).toMatch(/^[0-9a-f]{16}$/)
        expect(invocationGroups[0]).toContain(`ControlPath="${boxControlPath}"`)

        expect(resolveControlPathArg({ args: invocationGroups[1] ?? [] })).toBe(boxControlPath)
        expect(resolveControlPathArg({ args: invocationGroups[2] ?? [] })).not.toBe(boxControlPath)
        expect(resolveControlPathArg({ args: invocationGroups[3] ?? [] })).not.toBe(boxControlPath)
      } finally {
        await recorder.restoreEnvironment()
      }
    })

    it.skipIf(!isRealSshInstalled)(
      'passes control options that the real ssh reads as the socket path when the directory carries whitespace',
      async () => {
        const recorder = await installSshArgRecorder()
        // Kept short so the macOS socket path limit leaves the Control options
        // on. The name mixes a space with characters ssh takes literally
        // inside a double-quoted value.
        const spacedBaseDir = await mkdtemp(join(tmpdir(), 'up =#$~a ssh-'))

        try {
          testControlSocketDir = spacedBaseDir

          const service = new TempControlSocketDirSessionsSshService()
          await service.testHost({ url: 'ssh://box' })

          const invocationGroups = await resolveSshInvocationGroups({ dumpPath: recorder.dumpPath })
          const invocationArgs = invocationGroups[0] ?? []
          // A config dump takes the destination but no remote command, so only
          // the command goes.
          const configDump = await dumpRealSshConfig({ args: invocationArgs.slice(0, -1) })
          const controlSocketPath = resolveControlPathArg({ args: invocationArgs })

          expect(controlSocketPath).toContain(' ssh-')
          expect(configDump).toContain(`controlpath ${controlSocketPath}\n`)
          expect(configDump).toContain('controlmaster auto\n')
          expect(configDump).toContain('controlpersist 60\n')
        } finally {
          await rm(spacedBaseDir, { force: true, recursive: true })
          await recorder.restoreEnvironment()
        }
      },
    )

    it('closes every recorded control master once per path and swallows ssh failures', async () => {
      const recorder = await installSshArgRecorder()

      try {
        const service = new TempControlSocketDirSessionsSshService()
        await service.testHost({ url: 'ssh://box' })
        await service.testHost({ url: 'ssh://box' })
        await service.testHost({ url: 'ssh://other' })
        process.env.USAGE_PULSE_SSH_CONTROL_EXIT_FAILURE = 'true'

        await expect(service.closeControlMasters()).resolves.toBeUndefined()
        await service.closeControlMasters()

        const invocationGroups = await resolveSshInvocationGroups({ dumpPath: recorder.dumpPath })
        expect(invocationGroups).toHaveLength(5)

        const boxControlPath = resolveControlPathArg({ args: invocationGroups[0] ?? [] })
        const otherControlPath = resolveControlPathArg({ args: invocationGroups[2] ?? [] })
        expect(otherControlPath).not.toBe(boxControlPath)

        const exitInvocations = invocationGroups.slice(3)
        expect(resolveSortedInvocationStrings(exitInvocations)).toEqual(
          resolveSortedInvocationStrings([
            ['-O', 'exit', '-o', `ControlPath="${boxControlPath}"`, 'box'],
            ['-O', 'exit', '-o', `ControlPath="${otherControlPath}"`, 'other'],
          ]),
        )
      } finally {
        await recorder.restoreEnvironment()
      }
    })

    it('omits the control options when the control socket directory cannot be created', async () => {
      const recorder = await installSshArgRecorder()
      const blockedDir = await mkdtemp(join(tmpdir(), 'usage-pulse-ssh-blocked-'))
      const blockedFilePath = join(blockedDir, 'blocked-file')

      try {
        await writeFile(blockedFilePath, 'not a directory', 'utf8')
        testControlSocketDir = join(blockedFilePath, 'ssh')

        const service = new TempControlSocketDirSessionsSshService()
        await service.testHost({ url: 'ssh://box' })

        const invocationGroups = await resolveSshInvocationGroups({ dumpPath: recorder.dumpPath })
        const args = invocationGroups[0] ?? []

        expect(args).toContain('ServerAliveInterval=15')
        expect(args).toContain('ServerAliveCountMax=3')
        expect(
          args.filter((arg) => {
            return arg.startsWith('Control')
          }),
        ).toEqual([])
      } finally {
        await rm(blockedDir, { force: true, recursive: true })
        await recorder.restoreEnvironment()
      }
    })

    it('omits the control options and records nothing when the control socket path would exceed the platform limit', async () => {
      const recorder = await installSshArgRecorder()
      const limitBaseDir = await mkdtemp(join(tmpdir(), 'usage-pulse-ssh-limit-'))
      // 24 bytes are the joining slash plus the up-ssh-<16 hex> file name, so
      // this directory puts the socket path far above both the macOS limit
      // (104) and the Linux limit (108).
      const overLongDir = join(limitBaseDir, 'x'.repeat(120))

      try {
        expect(overLongDir.length + 24).toBeGreaterThanOrEqual(
          constant.sessions.ssh.controlSocketPathLimitBytesByOs[OS.LINUX],
        )
        testControlSocketDir = overLongDir

        const service = new TempControlSocketDirSessionsSshService()
        await service.testHost({ url: 'ssh://box' })
        await service.closeControlMasters()

        const invocationGroups = await resolveSshInvocationGroups({ dumpPath: recorder.dumpPath })
        expect(invocationGroups).toHaveLength(1)

        const args = invocationGroups[0] ?? []
        expect(args).toContain('ServerAliveInterval=15')
        expect(args).toContain('ServerAliveCountMax=3')
        expect(
          args.filter((arg) => {
            return arg.startsWith('Control')
          }),
        ).toEqual([])
      } finally {
        await rm(limitBaseDir, { force: true, recursive: true })
        await recorder.restoreEnvironment()
      }
    })

    it('accepts a control socket path that stays within the macOS limit', async () => {
      const recorder = await installSshArgRecorder()
      const limitBaseDir = await mkdtemp(join(tmpdir(), 'usage-pulse-ssh-limit-'))
      // The joining slash plus the up-ssh-<16 hex> file name add 24 bytes, so
      // a directory of exactly 79 bytes yields a 103-byte socket path, one
      // byte below the macOS limit of 104 (and below the Linux limit of 108).
      const exactDirNameLength = 79 - limitBaseDir.length - 1

      try {
        if (exactDirNameLength < 0) {
          throw new Error(`the tmpdir [${limitBaseDir}] is too long for an exact-length control dir fixture`)
        }
        testControlSocketDir = join(limitBaseDir, 'x'.repeat(exactDirNameLength))

        const service = new TempControlSocketDirSessionsSshService()
        await service.testHost({ url: 'ssh://box' })

        const invocationGroups = await resolveSshInvocationGroups({ dumpPath: recorder.dumpPath })
        const args = invocationGroups[0] ?? []
        expect(args).toContain('ControlMaster=auto')
        expect(args).toContain('ControlPersist=60')
        expect(resolveControlPathArg({ args })).toHaveLength(103)
      } finally {
        await rm(limitBaseDir, { force: true, recursive: true })
        await recorder.restoreEnvironment()
      }
    })

    it.each(['q"', 'p%z', 'd${HOME}'])(
      'omits the control options when the control socket path carries %s',
      async (reservedSample) => {
        const recorder = await installSshArgRecorder()
        const reservedBaseDir = await mkdtemp(join(tmpdir(), 'up reserved-'))

        try {
          testControlSocketDir = join(reservedBaseDir, reservedSample)
          // Ruled out so the test cannot pass through the length limit.
          const socketPathBytes = Buffer.byteLength(join(testControlSocketDir, 'up-ssh-0123456789abcdef'), 'utf8')
          expect(socketPathBytes).toBeLessThan(
            constant.sessions.ssh.controlSocketPathLimitBytesByOs[osUtil.resolvePlatform()],
          )

          const service = new TempControlSocketDirSessionsSshService()
          await service.testHost({ url: 'ssh://box' })
          await service.closeControlMasters()

          const invocationGroups = await resolveSshInvocationGroups({ dumpPath: recorder.dumpPath })
          expect(invocationGroups).toHaveLength(1)

          const args = invocationGroups[0] ?? []
          expect(args).toContain('ServerAliveInterval=15')
          expect(args).toContain('ServerAliveCountMax=3')
          expect(
            args.filter((arg) => {
              return arg.startsWith('Control')
            }),
          ).toEqual([])
        } finally {
          await rm(reservedBaseDir, { force: true, recursive: true })
          await recorder.restoreEnvironment()
        }
      },
    )

    it('creates the control socket directory with the restricted mode', async () => {
      const recorder = await installSshArgRecorder()
      const modeBaseDir = await mkdtemp(join(tmpdir(), 'usage-pulse-ssh-mode-'))
      const controlDir = join(modeBaseDir, 'ssh')

      try {
        testControlSocketDir = controlDir

        const service = new TempControlSocketDirSessionsSshService()
        await service.testHost({ url: 'ssh://box' })

        const stats = await stat(controlDir)
        expect(stats.mode & 0o777).toBe(constant.sessions.ssh.controlSocketDirMode)
      } finally {
        await rm(modeBaseDir, { force: true, recursive: true })
        await recorder.restoreEnvironment()
      }
    })

    it('omits the control options when the control socket path is a regular file', async () => {
      const recorder = await installSshArgRecorder()
      const fileBaseDir = await mkdtemp(join(tmpdir(), 'usage-pulse-ssh-file-'))
      const blockedFilePath = join(fileBaseDir, 'ssh')

      try {
        await writeFile(blockedFilePath, 'not a directory', 'utf8')
        testControlSocketDir = blockedFilePath

        const service = new TempControlSocketDirSessionsSshService()
        await service.testHost({ url: 'ssh://box' })

        const invocationGroups = await resolveSshInvocationGroups({ dumpPath: recorder.dumpPath })
        const args = invocationGroups[0] ?? []
        expect(args).toContain('ServerAliveInterval=15')
        expect(args).toContain('ServerAliveCountMax=3')
        expect(
          args.filter((arg) => {
            return arg.startsWith('Control')
          }),
        ).toEqual([])
      } finally {
        await rm(fileBaseDir, { force: true, recursive: true })
        await recorder.restoreEnvironment()
      }
    })

    it('passes no control options on the windows platform while keeping the keep-alive options', async () => {
      const recorder = await installSshArgRecorder()
      const resolvePlatformSpy = vi.spyOn(osUtil, 'resolvePlatform').mockReturnValue(OS.WINDOWS)

      try {
        const service = new TempControlSocketDirSessionsSshService()
        await service.testHost({ url: 'ssh://box' })
        await service.closeControlMasters()

        const invocationGroups = await resolveSshInvocationGroups({ dumpPath: recorder.dumpPath })
        expect(invocationGroups).toHaveLength(1)

        const args = invocationGroups[0] ?? []
        expect(args).toContain('ServerAliveInterval=15')
        expect(args).toContain('ServerAliveCountMax=3')
        expect(
          args.filter((arg) => {
            return arg.startsWith('Control')
          }),
        ).toEqual([])
      } finally {
        resolvePlatformSpy.mockRestore()
        await recorder.restoreEnvironment()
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
        const service = new TempControlSocketDirSessionsSshService()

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
        const service = new TempControlSocketDirSessionsSshService()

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
        const service = new TempControlSocketDirSessionsSshService()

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
        const service = new TempControlSocketDirSessionsSshService()

        await expect(
          service.interruptSession({ host: { ...sshHostFixture, url: '@box' }, sessionId: 'ses_op_remote' }),
        ).rejects.toThrow("'@box' is not a valid ssh host url")
      } finally {
        await shim.restoreEnvironment()
      }
    })
  },
)
