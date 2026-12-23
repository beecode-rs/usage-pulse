// Supplements: the per-service contract yamls next to the sessions services
// (focus/linux-service, focus/macos-service, focus/ghostty-service, focus/vscode-service,
// process-service, parser-service). Covers what they cannot express:
// - async rejections of the focus path: the windows platform dispatch error and the Linux
//   window-not-found, Wayland and xdotool-install errors (the contract runner's error
//   strategy catches synchronous throws only)
// - the real xdotool/ps child-process choreography of the Linux ancestor walk via stub
//   binaries prepended to PATH, including the exact windowactivate invocation
// - the real osascript child-process choreography of the macos VS Code window focus via a
//   stub binary prepended to PATH, including the exact bundle-path and window-index argv
// - the macos platform routing with the macOS helpers stubbed on the harness (open and
//   osascript never run)
// - the macos Ghostty focus resolution: same-cwd agent sessions ranked by surface-host
//   start time through the ps stub, the VS Code-hosted agent exclusion, and the
//   tty-exact focus path when Ghostty exposes terminal ttys
// - the macos Ghostty hidden-window outcome: the other-desktop rejection when the
//   focused terminal never becomes the front window (no Space switch possible)
// - the focus-support flow: the once-per-run xdotool presence check, the unsupported
//   flag, and the install-then-refresh path (pkexec never runs; the harness stubs it)
// - the remote focus flow: the ssh host lookup, the tmux session resolution with and
//   without a pid, and the tmux-companion handoff (the harness stubs both)
// - the local tmux fallback: when no terminal app bundle is found the attached tmux
//   clients are tried in Ghostty > Terminal.app > VS Code order, with the
//   tmux-companion app as the last resort (the harness stubs the locate calls)
// - the tmux-companion client: a tmux client owned by the tmux-companion app hands the
//   session switch to the companion focus api instead of only raising its window
// - the pid-less local flow: opencode sessions without a pid resolve their process
//   by working directory first, then fall back to the tmux cwd match (the harness
//   stubs the process resolution)
// - the hosted pid pick: a pid-less session takes the most recent process of its
//   directory that a tmux pane or a terminal app hosts, skipping detached daemons,
//   IDE helpers and attached processes without a terminal host
// - the interrupt flow behind the per-session refresh button: a local session id
//   goes to the local OpenCode daemon, a remote one to its configured ssh host,
//   a host that is no longer configured rejects before anything runs, and the
//   host failure reaches the caller (the harness stubs both interrupt calls)

import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { SessionsServiceContractHarness } from '#src/main/business/service/sessions/__tests__/_service-singleton-contract-harness'
import { OS } from '#src/shared/business/enum/os-enum'
import { SessionStatusMapper } from '#src/shared/business/enum/session-status-mapper-enum'
import { GhosttyFocusOutcomeMapper } from '#src/main/business/enum/ghostty-focus-outcome-mapper-enum'
import { osUtil } from '#src/main/util/os-util'

const fakeXdotoolScript = `#!/bin/sh
if [ -n "$USAGE_PULSE_XDOTOOL_ARGS_LOG" ]; then
  IFS='|'
  printf '%s\\n' "$*" >> "$USAGE_PULSE_XDOTOOL_ARGS_LOG"
fi
case "$1" in
  search)
    search_pid=
    is_onlyvisible=false
    previous_arg=
    for arg in "$@"; do
      if [ "$previous_arg" = "--pid" ]; then
        search_pid="$arg"
      fi
      if [ "$arg" = "--onlyvisible" ]; then
        is_onlyvisible=true
      fi
      previous_arg="$arg"
    done
    if [ -n "$USAGE_PULSE_XDOTOOL_WINDOW_PID" ] && [ "$search_pid" = "$USAGE_PULSE_XDOTOOL_WINDOW_PID" ]; then
      if [ "$is_onlyvisible" = true ] && [ "$USAGE_PULSE_XDOTOOL_WINDOW_HIDDEN" = "true" ]; then
        exit 1
      fi
      printf '%s\\n' "$USAGE_PULSE_XDOTOOL_WINDOW_ID"
      exit 0
    fi
    exit 1
    ;;
  *)
    exit 0
    ;;
esac
`

const fakePsScript = `#!/bin/sh
pid="$4"
resolve_value_by_pid() {
  if [ -n "$1" ]; then
    for pair in $(printf '%s' "$1" | tr ';' ' '); do
      case "$pair" in
        "$pid="*)
          printf '%s' "\${pair#*=}"
          return 0
          ;;
      esac
    done
  fi
  return 1
}
case "$2" in
  lstart=)
    if resolve_value_by_pid "$USAGE_PULSE_PS_LSTART_BY_PID"; then
      exit 0
    fi
    exit 1
    ;;
  tty=)
    if resolve_value_by_pid "$USAGE_PULSE_PS_TTY_BY_PID"; then
      exit 0
    fi
    exit 1
    ;;
esac
ppid=
if [ -n "$USAGE_PULSE_PS_PPID_BY_PID" ]; then
  for pair in $(printf '%s' "$USAGE_PULSE_PS_PPID_BY_PID" | tr ',' ' '); do
    case "$pair" in
      "$pid="*)
        ppid="\${pair#*=}"
        ;;
    esac
  done
fi
if [ -z "$ppid" ] && [ -n "$USAGE_PULSE_PS_DECREMENT_PPID" ]; then
  ppid="$((pid - 1))"
fi
if [ -z "$ppid" ]; then
  exit 1
fi
comm_path=$(resolve_value_by_pid "$USAGE_PULSE_PS_COMM_BY_PID" || printf '%s' '/usr/bin/usage-pulse-stub')
printf '%s %s\\n' "$ppid" "$comm_path"
`

const fakeOsascriptScript = `#!/bin/sh
script_arg="$2"
if [ -n "$USAGE_PULSE_OSASCRIPT_ARGS_LOG" ]; then
  shift 2
  IFS='|'
  printf '%s\\n' "$*" >> "$USAGE_PULSE_OSASCRIPT_ARGS_LOG"
fi
case "$script_arg" in
  *"name of every window"*)
    printf '%s\\n' "$USAGE_PULSE_OSASCRIPT_WINDOW_TITLES"
    ;;
esac
exit 0
`

const linuxWindowNotFoundMessage =
  'could not find an X11 window for the session terminal; it may run through a remote VS Code server or tunnel'

const linuxWaylandNotSupportedMessage =
  'focusing a session terminal on Linux is not supported on Wayland yet; the session has no X11 window'

const focusShimEnvKeys = [
  'USAGE_PULSE_PS_COMM_BY_PID',
  'USAGE_PULSE_PS_DECREMENT_PPID',
  'USAGE_PULSE_PS_LSTART_BY_PID',
  'USAGE_PULSE_PS_PPID_BY_PID',
  'USAGE_PULSE_PS_TTY_BY_PID',
  'USAGE_PULSE_XDOTOOL_ARGS_LOG',
  'USAGE_PULSE_XDOTOOL_WINDOW_HIDDEN',
  'USAGE_PULSE_XDOTOOL_WINDOW_ID',
  'USAGE_PULSE_XDOTOOL_WINDOW_PID',
] as const

const restoreEnvValue = (params: { key: string; value: string | undefined }) => {
  const { key, value } = params
  if (value === undefined) {
    delete process.env[key]
    return
  }

  process.env[key] = value
}

const installLinuxFocusShims = async () => {
  const binDir = await mkdtemp(join(tmpdir(), 'usage-pulse-focus-bin-'))
  const argsLogPath = join(binDir, 'xdotool-args.log')
  const originalPath = process.env.PATH
  const originalValues = focusShimEnvKeys.reduce<Record<string, string | undefined>>((acc, key) => {
    return { ...acc, [key]: process.env[key] }
  }, {})

  await writeFile(join(binDir, 'xdotool'), fakeXdotoolScript, 'utf8')
  await writeFile(join(binDir, 'ps'), fakePsScript, 'utf8')
  await chmod(join(binDir, 'xdotool'), 0o755)
  await chmod(join(binDir, 'ps'), 0o755)
  process.env.PATH = `${binDir}${delimiter}${originalPath}`
  process.env.USAGE_PULSE_XDOTOOL_ARGS_LOG = argsLogPath

  return {
    argsLogPath,
    restoreEnvironment: async () => {
      focusShimEnvKeys.forEach((key) => {
        restoreEnvValue({ key, value: originalValues[key] })
      })
      process.env.PATH = originalPath
      await rm(binDir, { force: true, recursive: true })
    },
    setPsCommByPid: (params: { commByPid: Record<string, string> }) => {
      const { commByPid } = params
      process.env.USAGE_PULSE_PS_COMM_BY_PID = joinSemicolonEntries({ entries: commByPid })
    },
    setPsDecrementMode: () => {
      process.env.USAGE_PULSE_PS_DECREMENT_PPID = 'true'
    },
    setPsLstartByPid: (params: { lstartByPid: Record<string, string> }) => {
      const { lstartByPid } = params
      process.env.USAGE_PULSE_PS_LSTART_BY_PID = joinSemicolonEntries({ entries: lstartByPid })
    },
    setPsPpidByPid: (params: { ppidByPid: Record<string, string> }) => {
      const { ppidByPid } = params
      process.env.USAGE_PULSE_PS_PPID_BY_PID = Object.entries(ppidByPid)
        .map(([pid, ppid]) => {
          return `${pid}=${ppid}`
        })
        .join(',')
    },
    setPsTtyByPid: (params: { ttyByPid: Record<string, string> }) => {
      const { ttyByPid } = params
      process.env.USAGE_PULSE_PS_TTY_BY_PID = joinSemicolonEntries({ entries: ttyByPid })
    },
    setWindowForPid: (params: { pid: string; windowId: string }) => {
      const { pid, windowId } = params
      process.env.USAGE_PULSE_XDOTOOL_WINDOW_PID = pid
      process.env.USAGE_PULSE_XDOTOOL_WINDOW_ID = windowId
    },
    setWindowHidden: () => {
      process.env.USAGE_PULSE_XDOTOOL_WINDOW_HIDDEN = 'true'
    },
  }
}

const joinSemicolonEntries = (params: { entries: Record<string, string> }): string => {
  const { entries } = params
  return Object.entries(entries)
    .map(([key, value]) => {
      return `${key}=${value}`
    })
    .join(';')
}

const installBinarylessPath = async () => {
  const binDir = await mkdtemp(join(tmpdir(), 'usage-pulse-focus-absent-'))
  const originalPath = process.env.PATH

  process.env.PATH = binDir

  return {
    restoreEnvironment: async () => {
      process.env.PATH = originalPath
      await rm(binDir, { force: true, recursive: true })
    },
  }
}

const installOsascriptShim = async () => {
  const binDir = await mkdtemp(join(tmpdir(), 'usage-pulse-osascript-bin-'))
  const argsLogPath = join(binDir, 'osascript-args.log')
  const originalPath = process.env.PATH
  const originalArgsLog = process.env.USAGE_PULSE_OSASCRIPT_ARGS_LOG
  const originalWindowTitles = process.env.USAGE_PULSE_OSASCRIPT_WINDOW_TITLES

  await writeFile(join(binDir, 'osascript'), fakeOsascriptScript, 'utf8')
  await chmod(join(binDir, 'osascript'), 0o755)
  process.env.PATH = `${binDir}${delimiter}${originalPath}`
  process.env.USAGE_PULSE_OSASCRIPT_ARGS_LOG = argsLogPath
  process.env.USAGE_PULSE_OSASCRIPT_WINDOW_TITLES = ''

  return {
    argsLogPath,
    restoreEnvironment: async () => {
      restoreEnvValue({ key: 'USAGE_PULSE_OSASCRIPT_ARGS_LOG', value: originalArgsLog })
      restoreEnvValue({ key: 'USAGE_PULSE_OSASCRIPT_WINDOW_TITLES', value: originalWindowTitles })
      process.env.PATH = originalPath
      await rm(binDir, { force: true, recursive: true })
    },
    setWindowTitles: (params: { windowTitles: string }) => {
      const { windowTitles } = params
      process.env.USAGE_PULSE_OSASCRIPT_WINDOW_TITLES = windowTitles
    },
  }
}

const readXdotoolInvocations = async (params: { argsLogPath: string }): Promise<string[]> => {
  const { argsLogPath } = params
  return (await readFile(argsLogPath, 'utf8')).trim().split('\n')
}

const readOsascriptInvocations = async (params: { argsLogPath: string }): Promise<string[]> => {
  const { argsLogPath } = params
  const logContent = await readFile(argsLogPath, 'utf8').catch(() => {
    return ''
  })

  return logContent.trim() === '' ? [] : logContent.trim().split('\n')
}

describe.skipIf(osUtil.resolvePlatform() === OS.WINDOWS)('SessionsService [contract supplement]', () => {
  it('activates the first ancestor window found by the Linux walk', async () => {
    const shim = await installLinuxFocusShims()

    try {
      shim.setPsPpidByPid({ ppidByPid: { '4242': '777' } })
      shim.setWindowForPid({ pid: '777', windowId: '123456' })
      const service = new SessionsServiceContractHarness({ focusPlatform: OS.LINUX })
      await service.focusSession({ cwd: '/home/user/project', pid: 4242 })
      const invocations = await readXdotoolInvocations({ argsLogPath: shim.argsLogPath })

      expect(invocations).toEqual([
        'search|--onlyvisible|--pid|4242',
        'search|--pid|4242',
        'search|--onlyvisible|--pid|777',
        'windowactivate|123456',
      ])
    } finally {
      await shim.restoreEnvironment()
    }
  })

  it('falls back to the unfiltered search when the window is off the current workspace', async () => {
    const shim = await installLinuxFocusShims()

    try {
      shim.setPsPpidByPid({ ppidByPid: { '4242': '777' } })
      shim.setWindowForPid({ pid: '777', windowId: '123456' })
      shim.setWindowHidden()
      const service = new SessionsServiceContractHarness({ focusPlatform: OS.LINUX })
      await service.focusSession({ cwd: '/home/user/project', pid: 4242 })
      const invocations = await readXdotoolInvocations({ argsLogPath: shim.argsLogPath })

      expect(invocations).toEqual([
        'search|--onlyvisible|--pid|4242',
        'search|--pid|4242',
        'search|--onlyvisible|--pid|777',
        'search|--pid|777',
        'windowactivate|123456',
      ])
    } finally {
      await shim.restoreEnvironment()
    }
  })

  it('rejects with the xdotool install hint when the xdotool binary is missing', async () => {
    const pathOverride = await installBinarylessPath()

    try {
      const service = new SessionsServiceContractHarness({ focusPlatform: OS.LINUX })

      await expect(service.focusSession({ cwd: '/home/user/project', pid: 4242 })).rejects.toThrow(
        'focusing a session terminal on Linux requires the xdotool tool; install it via the system package manager',
      )
    } finally {
      await pathOverride.restoreEnvironment()
    }
  })

  it('rejects with the window-not-found error when the session pid is already dead', async () => {
    const shim = await installLinuxFocusShims()
    try {
      const service = new SessionsServiceContractHarness({ focusPlatform: OS.LINUX, isWaylandSession: false })

      await expect(service.focusSession({ cwd: '/home/user/project', pid: 4242 })).rejects.toThrow(
        linuxWindowNotFoundMessage,
      )
      const invocations = await readXdotoolInvocations({ argsLogPath: shim.argsLogPath })

      expect(invocations).toEqual(['search|--onlyvisible|--pid|4242', 'search|--pid|4242'])
    } finally {
      await shim.restoreEnvironment()
    }
  })

  it('rejects with the Wayland-not-supported error on a Wayland session without an X11 window', async () => {
    const shim = await installLinuxFocusShims()
    try {
      const service = new SessionsServiceContractHarness({ focusPlatform: OS.LINUX, isWaylandSession: true })

      await expect(service.focusSession({ cwd: '/home/user/project', pid: 4242 })).rejects.toThrow(
        linuxWaylandNotSupportedMessage,
      )
    } finally {
      await shim.restoreEnvironment()
    }
  })

  it('rejects with the window-not-found error when the walk reaches init without finding a window', async () => {
    const shim = await installLinuxFocusShims()
    try {
      shim.setPsPpidByPid({ ppidByPid: { '4242': '1' } })
      const service = new SessionsServiceContractHarness({ focusPlatform: OS.LINUX, isWaylandSession: false })

      await expect(service.focusSession({ cwd: '/home/user/project', pid: 4242 })).rejects.toThrow(
        linuxWindowNotFoundMessage,
      )
      const invocations = await readXdotoolInvocations({ argsLogPath: shim.argsLogPath })

      expect(invocations).toEqual([
        'search|--onlyvisible|--pid|4242',
        'search|--pid|4242',
        'search|--onlyvisible|--pid|1',
        'search|--pid|1',
      ])
    } finally {
      await shim.restoreEnvironment()
    }
  })

  it('stops the Linux ancestor walk after twelve hops without a window', async () => {
    const shim = await installLinuxFocusShims()
    try {
      shim.setPsDecrementMode()
      const service = new SessionsServiceContractHarness({ focusPlatform: OS.LINUX, isWaylandSession: false })

      await expect(service.focusSession({ cwd: '/home/user/project', pid: 100 })).rejects.toThrow(
        linuxWindowNotFoundMessage,
      )
      const invocations = await readXdotoolInvocations({ argsLogPath: shim.argsLogPath })
      const firstInvocation = invocations[0]
      const lastInvocation = invocations[invocations.length - 1]

      expect(invocations).toHaveLength(24)
      expect(firstInvocation).toBe('search|--onlyvisible|--pid|100')
      expect(lastInvocation).toBe('search|--pid|89')
    } finally {
      await shim.restoreEnvironment()
    }
  })

  it('rejects the windows platform with the macOS-and-Linux support error', async () => {
    const service = new SessionsServiceContractHarness({ focusPlatform: OS.WINDOWS })

    await expect(service.focusSession({ cwd: 'C:\\Users\\user\\project', pid: 4242 })).rejects.toThrow(
      'focusing a session terminal is only supported on macOS and Linux',
    )
  })

  it('rejects focusing a local session when no pid or working directory is known', async () => {
    const service = new SessionsServiceContractHarness({ focusPlatform: OS.MACOS })

    await expect(service.focusSession({ cwd: '' })).rejects.toThrow(
      'focusing a local session terminal requires a session pid or working directory',
    )
  })

  it('resolves a pid-less local session by its working directory before the bundle walk', async () => {
    const service = new SessionsServiceContractHarness({
      focusPlatform: OS.MACOS,
      macOsBundlePath: '/Applications/Ghostty.app',
    })
    service.localPidByCwd = 555

    await service.focusSession({ cwd: '/Users/user/project' })

    expect(service.localPidByCwdResolveCalls).toEqual([{ cwd: '/Users/user/project' }])
    expect(service.macOsBundleResolveCalls).toEqual([{ hopCount: 0, pid: 555 }])
    expect(service.macOsTabFocusCalls).toEqual([{ cwd: '/Users/user/project', matchRank: 0 }])
    expect(service.localTmuxSessionResolveCalls).toEqual([{ cwd: '/Users/user/project', pid: undefined }])
  })

  it('passes the session name into the tmux pane title match for a pid-less session', async () => {
    const service = new SessionsServiceContractHarness({ focusPlatform: OS.MACOS })
    service.localTmuxSessionName = 'usage-pulse01'

    await service.focusSession({ cwd: '/Users/milos/code/usage-pulse', name: 'Red progress at 100% usage' })

    expect(service.localTmuxSessionResolveCalls).toEqual([
      { cwd: '/Users/milos/code/usage-pulse', name: 'Red progress at 100% usage', pid: undefined },
    ])
    expect(service.companionFocusCalls).toEqual([{ host: undefined, sessionName: 'usage-pulse01' }])
    expect(service.localPidByCwdResolveCalls).toEqual([])
  })

  it('falls back to the tmux cwd match when no local pid can be resolved', async () => {
    const service = new SessionsServiceContractHarness({ focusPlatform: OS.MACOS })
    service.localPidByCwd = undefined
    service.localTmuxSessionName = 's07'

    await service.focusSession({ cwd: '/Users/user/project' })

    expect(service.localTmuxSessionResolveCalls).toEqual([{ cwd: '/Users/user/project', pid: undefined }])
    expect(service.companionFocusCalls).toEqual([{ host: undefined, sessionName: 's07' }])
    expect(service.macOsBundleResolveCalls).toEqual([])
  })

  it('rejects when a pid-less local session has neither a process nor a tmux session', async () => {
    const service = new SessionsServiceContractHarness({ focusPlatform: OS.MACOS })
    service.localPidByCwd = undefined
    service.localTmuxSessionName = undefined

    await expect(service.focusSession({ cwd: '/Users/user/project' })).rejects.toThrow(
      'could not find a terminal app or a tmux session hosting the session process',
    )
  })

  it('skips detached and unhosted processes and focuses the tmux pane hosting the terminal process', async () => {
    const service = new SessionsServiceContractHarness({ focusPlatform: OS.MACOS })
    service.isLocalPidByCwdStubbed = false
    service.macOsBundleResolveError = new Error('could not find an application bundle for the session process')
    service.localPidsByCwd = [9001, 9002, 3003]
    service.localPaneSessionNameByPid = { 3003: 'work' }
    service.localTmuxSessionNameByPid = { 3003: 'work' }
    service.localTtyPids = [9001, 3003]

    await service.focusSession({ cwd: '/Users/user/project' })

    expect(service.macOsBundleResolveCalls.map((call) => call.pid)).toEqual([9001, 3003])
    expect(service.companionFocusCalls).toEqual([{ host: undefined, sessionName: 'work' }])
  })

  it('focuses the terminal app hosting the attached process when no tmux pane hosts the directory', async () => {
    const service = new SessionsServiceContractHarness({
      focusPlatform: OS.MACOS,
      macOsBundlePath: '/Applications/Ghostty.app',
    })
    service.isLocalPidByCwdStubbed = false
    service.localPidsByCwd = [9001, 7001]
    service.localTtyPids = [7001]

    await service.focusSession({ cwd: '/Users/user/project' })

    expect(service.macOsBundleResolveCalls.map((call) => call.pid)).toEqual([7001, 7001])
    expect(service.macOsTabFocusCalls).toEqual([{ cwd: '/Users/user/project', matchRank: 0 }])
  })

  it('rejects a pid-less session whose directory holds only detached processes', async () => {
    const service = new SessionsServiceContractHarness({ focusPlatform: OS.MACOS })
    service.isLocalPidByCwdStubbed = false
    service.localPidsByCwd = [9001, 9002]

    await expect(service.focusSession({ cwd: '/Users/user/project' })).rejects.toThrow(
      'could not find a terminal app or a tmux session hosting the session process',
    )

    expect(service.macOsBundleResolveCalls).toEqual([])
    expect(service.companionFocusCalls).toEqual([])
  })

  it('keeps an attached process for the Linux window lookup when no tmux pane hosts it', async () => {
    const pathOverride = await installBinarylessPath()

    try {
      const service = new SessionsServiceContractHarness({ focusPlatform: OS.LINUX, isWaylandSession: false })
      service.isLocalPidByCwdStubbed = false
      service.localPidsByCwd = [9001, 7001]
      service.localTtyPids = [7001]

      await expect(service.focusSession({ cwd: '/home/user/project' })).rejects.toThrow(
        'focusing a session terminal on Linux requires the xdotool tool; install it via the system package manager',
      )
    } finally {
      await pathOverride.restoreEnvironment()
    }
  })

  it('focuses a remote session through the tmux-companion app', async () => {
    const host = { id: 'host-1', isEnabled: true, url: 'ssh://user@remote.example:2222' }
    const service = new SessionsServiceContractHarness({ focusPlatform: OS.MACOS })
    service.sshHostsById['host-1'] = host
    service.remoteTmuxSessionName = 's03'

    await service.focusSession({ cwd: '/home/user/project', hostId: 'host-1', pid: 7 })

    expect(service.remoteTmuxSessionResolveCalls).toEqual([{ cwd: '/home/user/project', host, pid: 7 }])
    expect(service.companionFocusCalls).toEqual([{ host, sessionName: 's03' }])
  })

  it('focuses a remote session without a pid by matching the tmux pane cwd', async () => {
    const host = { id: 'host-1', isEnabled: true, url: 'remote.example' }
    const service = new SessionsServiceContractHarness({ focusPlatform: OS.MACOS })
    service.sshHostsById['host-1'] = host
    service.remoteTmuxSessionName = 's01'

    await service.focusSession({ cwd: '/home/user/project', hostId: 'host-1' })

    expect(service.remoteTmuxSessionResolveCalls).toEqual([{ cwd: '/home/user/project', host, pid: undefined }])
    expect(service.companionFocusCalls).toEqual([{ host, sessionName: 's01' }])
  })

  it('rejects focusing a remote session when no tmux session hosts it', async () => {
    const service = new SessionsServiceContractHarness({ focusPlatform: OS.MACOS })
    service.sshHostsById['host-1'] = { id: 'host-1', isEnabled: true, url: 'remote.example' }
    service.remoteTmuxSessionName = undefined

    await expect(service.focusSession({ cwd: '/home/user/project', hostId: 'host-1', pid: 7 })).rejects.toThrow(
      'could not find a tmux session hosting the session on the remote machine',
    )

    expect(service.companionFocusCalls).toEqual([])
  })

  it('rejects focusing a remote session whose ssh host is no longer configured', async () => {
    const service = new SessionsServiceContractHarness({ focusPlatform: OS.MACOS })

    await expect(service.focusSession({ cwd: '/home/user/project', hostId: 'host-gone', pid: 7 })).rejects.toThrow(
      "cannot focus the remote session: the ssh host 'host-gone' is no longer configured",
    )
  })

  it('falls back to the tmux-companion app when no terminal app bundle hosts the session', async () => {
    const service = new SessionsServiceContractHarness({ focusPlatform: OS.MACOS })
    service.macOsBundleResolveError = new Error('could not find an application bundle for the session process')
    service.localTmuxSessionName = 's05'

    await service.focusSession({ cwd: '/Users/user/project', pid: 4242 })

    expect(service.localTmuxSessionResolveCalls).toEqual([{ cwd: '/Users/user/project', pid: 4242 }])
    expect(service.companionFocusCalls).toEqual([{ host: undefined, sessionName: 's05' }])
    expect(service.macOsBundleActivateCalls).toEqual([])
  })

  it('focuses the Ghostty terminal hosting the attached tmux client', async () => {
    const service = new SessionsServiceContractHarness({ focusPlatform: OS.MACOS })
    service.macOsBundleResolveError = new Error('could not find an application bundle for the session process')
    service.localTmuxSessionName = 's05'
    service.localTmuxClientTtys = ['/dev/ttys009']
    service.macOsTmuxClientBundlePathByTty['/dev/ttys009'] = '/Applications/Ghostty.app'
    service.macOsGhosttyTtyFocusOutcome = GhosttyFocusOutcomeMapper.FOCUSED

    await service.focusSession({ cwd: '/Users/user/project', pid: 4242 })

    expect(service.macOsTtyFocusCalls).toEqual([{ sessionTty: '/dev/ttys009' }])
    expect(service.companionFocusCalls).toEqual([])
  })

  it('skips a missing Ghostty tmux client and activates the next known terminal app', async () => {
    const service = new SessionsServiceContractHarness({ focusPlatform: OS.MACOS })
    service.macOsBundleResolveError = new Error('could not find an application bundle for the session process')
    service.localTmuxSessionName = 's05'
    service.localTmuxClientTtys = ['/dev/ttys009', '/dev/ttys010']
    service.macOsTmuxClientBundlePathByTty['/dev/ttys009'] = '/Applications/Ghostty.app'
    service.macOsTmuxClientBundlePathByTty['/dev/ttys010'] = '/System/Applications/Utilities/Terminal.app'
    service.macOsGhosttyTtyFocusOutcome = GhosttyFocusOutcomeMapper.MISSING

    await service.focusSession({ cwd: '/Users/user/project', pid: 4242 })

    expect(service.macOsTtyFocusCalls).toEqual([{ sessionTty: '/dev/ttys009' }])
    expect(service.macOsBundleActivateCalls).toEqual([{ bundlePath: '/System/Applications/Utilities/Terminal.app' }])
    expect(service.companionFocusCalls).toEqual([])
  })

  it('prefers the Ghostty tmux client over a Terminal.app client regardless of order', async () => {
    const service = new SessionsServiceContractHarness({ focusPlatform: OS.MACOS })
    service.macOsBundleResolveError = new Error('could not find an application bundle for the session process')
    service.localTmuxSessionName = 's05'
    service.localTmuxClientTtys = ['/dev/ttys010', '/dev/ttys009']
    service.macOsTmuxClientBundlePathByTty['/dev/ttys009'] = '/Applications/Ghostty.app'
    service.macOsTmuxClientBundlePathByTty['/dev/ttys010'] = '/System/Applications/Utilities/Terminal.app'
    service.macOsGhosttyTtyFocusOutcome = GhosttyFocusOutcomeMapper.FOCUSED

    await service.focusSession({ cwd: '/Users/user/project', pid: 4242 })

    expect(service.macOsTtyFocusCalls).toEqual([{ sessionTty: '/dev/ttys009' }])
    expect(service.macOsBundleActivateCalls).toEqual([])
  })

  it('hands the session switch to the tmux-companion app when it owns the attached tmux client', async () => {
    const service = new SessionsServiceContractHarness({ focusPlatform: OS.MACOS })
    service.macOsBundleResolveError = new Error('could not find an application bundle for the session process')
    service.localTmuxSessionName = 's05'
    service.localTmuxClientTtys = ['/dev/ttys009']
    service.macOsTmuxClientBundlePathByTty['/dev/ttys009'] = '/Applications/Tmux Companion.app'

    await service.focusSession({ cwd: '/Users/user/project', pid: 4242 })

    expect(service.companionFocusCalls).toEqual([{ host: undefined, sessionName: 's05' }])
    expect(service.macOsBundleActivateCalls).toEqual([])
  })

  it('prefers a Ghostty tmux client over a tmux-companion client regardless of order', async () => {
    const service = new SessionsServiceContractHarness({ focusPlatform: OS.MACOS })
    service.macOsBundleResolveError = new Error('could not find an application bundle for the session process')
    service.localTmuxSessionName = 's05'
    service.localTmuxClientTtys = ['/dev/ttys009', '/dev/ttys010']
    service.macOsTmuxClientBundlePathByTty['/dev/ttys009'] = '/Applications/Tmux Companion.app'
    service.macOsTmuxClientBundlePathByTty['/dev/ttys010'] = '/Applications/Ghostty.app'
    service.macOsGhosttyTtyFocusOutcome = GhosttyFocusOutcomeMapper.FOCUSED

    await service.focusSession({ cwd: '/Users/user/project', pid: 4242 })

    expect(service.macOsTtyFocusCalls).toEqual([{ sessionTty: '/dev/ttys010' }])
    expect(service.companionFocusCalls).toEqual([])
  })

  it('moves the tmux-companion session switch behind a Ghostty client that cannot be focused', async () => {
    const service = new SessionsServiceContractHarness({ focusPlatform: OS.MACOS })
    service.macOsBundleResolveError = new Error('could not find an application bundle for the session process')
    service.localTmuxSessionName = 's05'
    service.localTmuxClientTtys = ['/dev/ttys010', '/dev/ttys009']
    service.macOsTmuxClientBundlePathByTty['/dev/ttys009'] = '/Applications/Tmux Companion.app'
    service.macOsTmuxClientBundlePathByTty['/dev/ttys010'] = '/Applications/Ghostty.app'
    service.macOsGhosttyTtyFocusOutcome = GhosttyFocusOutcomeMapper.MISSING

    await service.focusSession({ cwd: '/Users/user/project', pid: 4242 })

    expect(service.macOsTtyFocusCalls).toEqual([{ sessionTty: '/dev/ttys010' }])
    expect(service.companionFocusCalls).toEqual([{ host: undefined, sessionName: 's05' }])
    expect(service.macOsBundleActivateCalls).toEqual([])
  })

  it('rejects with the ancestry error when neither a terminal app nor a tmux session hosts the session', async () => {
    const service = new SessionsServiceContractHarness({ focusPlatform: OS.MACOS })
    service.macOsBundleResolveError = new Error('could not find process 4242; the session may have ended')
    service.localTmuxSessionName = undefined

    await expect(service.focusSession({ cwd: '/Users/user/project', pid: 4242 })).rejects.toThrow(
      'could not find process 4242; the session may have ended',
    )

    expect(service.companionFocusCalls).toEqual([])
  })

  it('falls back to the tmux-companion app on Linux when no X11 window hosts the session', async () => {
    const shim = await installLinuxFocusShims()
    shim.setPsPpidByPid({ ppidByPid: { '4242': '1' } })

    try {
      const service = new SessionsServiceContractHarness({ focusPlatform: OS.LINUX, isWaylandSession: false })
      service.localTmuxSessionName = 's02'

      await service.focusSession({ cwd: '/home/user/project', pid: 4242 })

      expect(service.localTmuxSessionResolveCalls).toEqual([{ cwd: '/home/user/project', pid: 4242 }])
      expect(service.companionFocusCalls).toEqual([{ host: undefined, sessionName: 's02' }])
    } finally {
      await shim.restoreEnvironment()
    }
  })

  it('routes a macos platform into the bundle flow and focuses the matching Ghostty tab', async () => {
    const service = new SessionsServiceContractHarness({
      focusPlatform: OS.MACOS,
      macOsBundlePath: '/Applications/Ghostty.app',
    })
    await service.focusSession({ cwd: '/Users/user/project', pid: 4242 })

    expect(service.macOsBundleResolveCalls).toEqual([{ hopCount: 0, pid: 4242 }])
    expect(service.macOsBundleActivateCalls).toEqual([])
    expect(service.macOsTabFocusCalls).toEqual([{ cwd: '/Users/user/project', matchRank: 0 }])
  })

  it('activates the Ghostty bundle only when no terminal matched the session', async () => {
    const service = new SessionsServiceContractHarness({
      focusPlatform: OS.MACOS,
      macOsBundlePath: '/Applications/Ghostty.app',
    })
    service.macOsGhosttyTabFocusOutcome = GhosttyFocusOutcomeMapper.MISSING
    await service.focusSession({ cwd: '/Users/user/project', pid: 4242 })

    expect(service.macOsTabFocusCalls).toEqual([{ cwd: '/Users/user/project', matchRank: 0 }])
    expect(service.macOsBundleActivateCalls).toEqual([{ bundlePath: '/Applications/Ghostty.app' }])
  })

  it('focuses the Ghostty terminal whose tty matches the session surface host', async () => {
    const shim = await installLinuxFocusShims()

    try {
      shim.setPsPpidByPid({ ppidByPid: { '4242': '5001', '5001': '5100', '5100': '9999', '9999': '1' } })
      shim.setPsCommByPid({ commByPid: { '9999': '/Applications/Ghostty.app/Contents/MacOS/ghostty' } })
      shim.setPsTtyByPid({ ttyByPid: { '5100': 'ttys011' } })
      const service = new SessionsServiceContractHarness({
        focusPlatform: OS.MACOS,
        macOsBundlePath: '/Applications/Ghostty.app',
      })
      service.macOsGhosttyTtySupport = true
      service.isMacOsGhosttySessionTtyStubbed = false
      service.macOsGhosttyTtyFocusOutcome = GhosttyFocusOutcomeMapper.FOCUSED
      await service.focusSession({ cwd: '/Users/user/project', pid: 4242 })

      expect(service.macOsTtyFocusCalls).toEqual([{ sessionTty: '/dev/ttys011' }])
      expect(service.macOsTabFocusCalls).toEqual([])
    } finally {
      await shim.restoreEnvironment()
    }
  })

  it('falls back to the ranked cwd match when the tty match reports the terminal missing', async () => {
    const service = new SessionsServiceContractHarness({
      focusPlatform: OS.MACOS,
      macOsBundlePath: '/Applications/Ghostty.app',
    })
    service.macOsGhosttyTtySupport = true
    service.macOsGhosttySessionTty = '/dev/ttys011'
    service.macOsGhosttyFocusPeers = [
      { hostPid: 5100, hostStartedAtMs: 1788357898000, pid: 4242 },
      { hostPid: 6100, hostStartedAtMs: 1788367210000, pid: 7777 },
    ]
    await service.focusSession({ cwd: '/Users/user/project', pid: 7777 })

    expect(service.macOsTtyFocusCalls).toEqual([{ sessionTty: '/dev/ttys011' }])
    expect(service.macOsTabFocusCalls).toEqual([{ cwd: '/Users/user/project', matchRank: 1 }])
  })

  it('rejects with the other-desktop hint when the tty-focused terminal never reaches the front', async () => {
    const service = new SessionsServiceContractHarness({
      focusPlatform: OS.MACOS,
      macOsBundlePath: '/Applications/Ghostty.app',
    })
    service.macOsGhosttyTtySupport = true
    service.macOsGhosttySessionTty = '/dev/ttys011'
    service.macOsGhosttyTtyFocusOutcome = GhosttyFocusOutcomeMapper.HIDDEN

    await expect(service.focusSession({ cwd: '/Users/user/project', pid: 4242 })).rejects.toThrow(
      'the terminal is on another desktop or minimized',
    )

    expect(service.macOsTabFocusCalls).toEqual([])
  })

  it('rejects with the other-desktop hint when the cwd-matched tab never reaches the front', async () => {
    const service = new SessionsServiceContractHarness({
      focusPlatform: OS.MACOS,
      macOsBundlePath: '/Applications/Ghostty.app',
    })
    service.macOsGhosttyTabFocusOutcome = GhosttyFocusOutcomeMapper.HIDDEN

    await expect(service.focusSession({ cwd: '/Users/user/project', pid: 4242 })).rejects.toThrow(
      'the terminal is on another desktop or minimized',
    )

    expect(service.macOsTabFocusCalls).toEqual([{ cwd: '/Users/user/project', matchRank: 0 }])
  })

  it('ranks same-cwd Ghostty agent sessions by surface host age for the cwd fallback', async () => {
    const shim = await installLinuxFocusShims()

    try {
      shim.setPsPpidByPid({
        ppidByPid: {
          '4242': '5001',
          '5001': '5100',
          '5100': '9999',
          '7777': '6001',
          '6001': '6100',
          '6100': '9999',
          '8888': '7001',
          '7001': '7100',
          '7100': '9998',
          '9998': '1',
          '9999': '1',
        },
      })
      shim.setPsCommByPid({
        commByPid: {
          '9998': '/Applications/Visual Studio Code.app/Contents/MacOS/Electron',
          '9999': '/Applications/Ghostty.app/Contents/MacOS/ghostty',
        },
      })
      shim.setPsLstartByPid({ lstartByPid: { '5100': 'Wed Sep  2 08:18:07 2026', '6100': 'Wed Sep  2 10:40:10 2026' } })
      const service = new SessionsServiceContractHarness({
        focusPlatform: OS.MACOS,
        macOsBundlePath: '/Applications/Ghostty.app',
      })
      service.isMacOsGhosttyPeersStubbed = false
      service.macOsAgentsQueryStdout = JSON.stringify([
        {
          cwd: '/Users/user/project',
          kind: 'interactive',
          name: 'project-a',
          pid: 4242,
          sessionId: 'session-a',
          startedAt: 1,
          status: SessionStatusMapper.IDLE,
        },
        {
          cwd: '/Users/user/project',
          kind: 'interactive',
          name: 'project-b',
          pid: 7777,
          sessionId: 'session-b',
          startedAt: 2,
          status: SessionStatusMapper.BUSY,
        },
        {
          cwd: '/Users/user/project',
          kind: 'interactive',
          name: 'project-vscode',
          pid: 8888,
          sessionId: 'session-c',
          startedAt: 3,
          status: SessionStatusMapper.IDLE,
        },
      ])
      await service.focusSession({ cwd: '/Users/user/project', pid: 7777 })

      expect(service.macOsTabFocusCalls).toEqual([{ cwd: '/Users/user/project', matchRank: 1 }])

      service.macOsTabFocusCalls.length = 0
      await service.focusSession({ cwd: '/Users/user/project', pid: 4242 })

      expect(service.macOsTabFocusCalls).toEqual([{ cwd: '/Users/user/project', matchRank: 0 }])
    } finally {
      await shim.restoreEnvironment()
    }
  })

  it('falls back to the first cwd match when the agents query output is unusable', async () => {
    const shim = await installLinuxFocusShims()

    try {
      shim.setPsPpidByPid({ ppidByPid: { '4242': '5001', '5001': '5100', '5100': '9999', '9999': '1' } })
      shim.setPsCommByPid({ commByPid: { '9999': '/Applications/Ghostty.app/Contents/MacOS/ghostty' } })
      const service = new SessionsServiceContractHarness({
        focusPlatform: OS.MACOS,
        macOsBundlePath: '/Applications/Ghostty.app',
      })
      service.isMacOsGhosttyPeersStubbed = false
      service.macOsAgentsQueryStdout = 'not json'
      await service.focusSession({ cwd: '/Users/user/project', pid: 4242 })

      expect(service.macOsTabFocusCalls).toEqual([{ cwd: '/Users/user/project', matchRank: 0 }])
    } finally {
      await shim.restoreEnvironment()
    }
  })

  it('routes a macos platform into the bundle flow but skips the tab focus for other terminals', async () => {
    const service = new SessionsServiceContractHarness({
      focusPlatform: OS.MACOS,
      macOsBundlePath: '/Applications/iTerm.app',
    })
    await service.focusSession({ cwd: '/Users/user/project', pid: 4242 })

    expect(service.macOsBundleActivateCalls).toEqual([{ bundlePath: '/Applications/iTerm.app' }])
    expect(service.macOsTabFocusCalls).toEqual([])
    expect(service.macOsWindowFocusCalls).toEqual([])
  })

  it('routes a macos platform into the bundle flow but skips the tab focus without a cwd', async () => {
    const service = new SessionsServiceContractHarness({
      focusPlatform: OS.MACOS,
      macOsBundlePath: '/Applications/Ghostty.app',
    })
    await service.focusSession({ cwd: '', pid: 4242 })

    expect(service.macOsTabFocusCalls).toEqual([])
    expect(service.macOsWindowFocusCalls).toEqual([])
  })

  it('routes a macos platform into the bundle flow and focuses the matching VS Code window', async () => {
    const service = new SessionsServiceContractHarness({
      focusPlatform: OS.MACOS,
      macOsBundlePath: '/Applications/Visual Studio Code.app',
    })
    await service.focusSession({ cwd: '/Users/user/claude-code-helper', pid: 4242 })

    expect(service.macOsBundleActivateCalls).toEqual([{ bundlePath: '/Applications/Visual Studio Code.app' }])
    expect(service.macOsTabFocusCalls).toEqual([])
    expect(service.macOsWindowFocusCalls).toEqual([
      { bundlePath: '/Applications/Visual Studio Code.app', cwd: '/Users/user/claude-code-helper' },
    ])
  })

  it('raises the VS Code window whose workspace name matches the session cwd', async () => {
    const shim = await installOsascriptShim()

    try {
      shim.setWindowTitles({
        windowTitles: '◐ session-focus-button.tsx — claude-code-helper\nemotify\nGit Graph — bm (Workspace)',
      })
      const service = new SessionsServiceContractHarness({
        focusPlatform: OS.MACOS,
        macOsBundlePath: '/Applications/Visual Studio Code.app',
      })
      service.isMacOsWindowFocusStubbed = false
      await service.focusSession({ cwd: '/Users/milos/code/claude-code-helper', pid: 4242 })
      const invocations = await readOsascriptInvocations({ argsLogPath: shim.argsLogPath })

      expect(invocations).toHaveLength(2)
      expect(invocations[0]).toContain('--|/Applications/Visual Studio Code.app')
      expect(invocations[1]).toContain('--|/Applications/Visual Studio Code.app|1')
    } finally {
      await shim.restoreEnvironment()
    }
  })

  it('skips the VS Code raise call when no window matches the session cwd', async () => {
    const shim = await installOsascriptShim()

    try {
      shim.setWindowTitles({ windowTitles: 'emotify\nGit Graph — bm (Workspace)' })
      const service = new SessionsServiceContractHarness({
        focusPlatform: OS.MACOS,
        macOsBundlePath: '/Applications/Visual Studio Code.app',
      })
      service.isMacOsWindowFocusStubbed = false
      await service.focusSession({ cwd: '/Users/milos/code/claude-code-helper', pid: 4242 })
      const invocations = await readOsascriptInvocations({ argsLogPath: shim.argsLogPath })

      expect(invocations).toHaveLength(1)
    } finally {
      await shim.restoreEnvironment()
    }
  })
})

describe.skipIf(osUtil.resolvePlatform() === OS.WINDOWS)('SessionsService focus support [contract supplement]', () => {
  it('reports focus supported off linux without touching the install path', async () => {
    const service = new SessionsServiceContractHarness({ focusPlatform: OS.MACOS })

    await expect(service.isFocusSupported()).resolves.toBe(true)
    expect(service.linuxFocusToolInstallAttemptCount).toBe(0)
  })

  it('checks the xdotool binary only once per app run', async () => {
    const shim = await installLinuxFocusShims()

    try {
      const service = new SessionsServiceContractHarness({ focusPlatform: OS.LINUX })
      await expect(service.isFocusSupported()).resolves.toBe(true)
      await expect(service.isFocusSupported()).resolves.toBe(true)
      const invocations = await readXdotoolInvocations({ argsLogPath: shim.argsLogPath })

      expect(invocations).toEqual(['version'])
    } finally {
      await shim.restoreEnvironment()
    }
  })

  it('reports focus unsupported when the xdotool binary is absent', async () => {
    const pathOverride = await installBinarylessPath()

    try {
      const service = new SessionsServiceContractHarness({ focusPlatform: OS.LINUX })

      await expect(service.isFocusSupported()).resolves.toBe(false)
    } finally {
      await pathOverride.restoreEnvironment()
    }
  })

  it('refreshes the cached focus support after installing the tool', async () => {
    const service = new SessionsServiceContractHarness({ focusPlatform: OS.LINUX })
    service.isLinuxFocusToolInstalled = false

    await expect(service.isFocusSupported()).resolves.toBe(false)

    service.isLinuxFocusToolInstalled = true

    await service.installFocusTool()
    await expect(service.isFocusSupported()).resolves.toBe(true)
    expect(service.linuxFocusToolInstallAttemptCount).toBe(1)
  })

  it('rejects with a wrapped message when the focus tool install fails', async () => {
    const service = new SessionsServiceContractHarness({ focusPlatform: OS.LINUX })
    service.linuxFocusToolInstallError = new Error('polkit dismissed the prompt')

    await expect(service.installFocusTool()).rejects.toThrow('installing xdotool failed: polkit dismissed the prompt')
  })
})

describe.skipIf(osUtil.resolvePlatform() === OS.WINDOWS)('SessionsService interrupt [contract supplement]', () => {
  it('interrupts a local session through the local OpenCode daemon', async () => {
    const service = new SessionsServiceContractHarness({ focusPlatform: OS.LINUX })

    await expect(service.interruptSession({ sessionId: 'ses_local' })).resolves.toBeUndefined()
    expect(service.localInterruptCalls).toEqual(['ses_local'])
    expect(service.remoteInterruptCalls).toEqual([])
  })

  it('interrupts a remote session on its configured ssh host', async () => {
    const host = { id: 'host-1', isEnabled: true, url: 'remote.example' }
    const service = new SessionsServiceContractHarness({ focusPlatform: OS.LINUX })
    service.sshHostsById['host-1'] = host

    await expect(service.interruptSession({ hostId: 'host-1', sessionId: 'ses_remote' })).resolves.toBeUndefined()
    expect(service.remoteInterruptCalls).toEqual([{ host, sessionId: 'ses_remote' }])
    expect(service.localInterruptCalls).toEqual([])
  })

  it('rejects interrupting a remote session whose ssh host is no longer configured', async () => {
    const service = new SessionsServiceContractHarness({ focusPlatform: OS.LINUX })

    await expect(service.interruptSession({ hostId: 'host-gone', sessionId: 'ses_remote' })).rejects.toThrow(
      "cannot stop the remote session: the ssh host 'host-gone' is no longer configured",
    )
    expect(service.remoteInterruptCalls).toEqual([])
    expect(service.localInterruptCalls).toEqual([])
  })

  it('passes the host interrupt failure through to the caller', async () => {
    const host = { id: 'host-1', isEnabled: true, url: 'remote.example' }
    const service = new SessionsServiceContractHarness({ focusPlatform: OS.LINUX })
    service.sshHostsById['host-1'] = host
    service.remoteInterruptError = new Error(
      "stopping the OpenCode session 'ses_remote' on 'remote.example' failed: HTTP 404 Not Found",
    )

    await expect(service.interruptSession({ hostId: 'host-1', sessionId: 'ses_remote' })).rejects.toThrow(
      "stopping the OpenCode session 'ses_remote' on 'remote.example' failed: HTTP 404 Not Found",
    )
    expect(service.remoteInterruptCalls).toEqual([{ host, sessionId: 'ses_remote' }])
  })
})
