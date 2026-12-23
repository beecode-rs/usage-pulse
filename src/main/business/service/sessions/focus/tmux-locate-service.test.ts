// Supplements: the pure parser contracts cover the list-panes and client-tty
// line shapes; the seam no contract yaml reaches is the local tmux spawn
// itself. A packaged app launched from Finder or the Dock inherits only
// /usr/bin:/bin:/usr/sbin:/sbin, where a tmux installed into ~/.local/bin or
// Homebrew is unreachable, so the local tmux lookup silently finds nothing and
// focus falls back to the terminal-app error. The fake tmux shim below is only
// reachable through the user bin dirs prepended to the child PATH, with HOME
// pointed at a temp dir and PATH reduced to the packaged-app default, so the
// test fails whenever the env enrichment is dropped from the tmux spawn.
// The batch lookups behind the pid-less focus (the tmux session of several pids
// in one pass, and the pids that hold a terminal) run against the same fake tmux
// plus a fake ps, so their child-process choreography is covered as well.

import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { SessionsFocusTmuxLocateService } from '#src/main/business/service/sessions/focus/tmux-locate-service'
import { osUtil } from '#src/main/util/os-util'
import { OS } from '#src/shared/business/enum/os-enum'

const fakeTmuxScript = `#!/bin/sh
printf 's09\\t4242\\t/home/user/project\\t5\\tOC | tmux focus via user bin dirs\\n'
`

const fakeLookupTmuxScript = `#!/bin/sh
if [ -n "$USAGE_PULSE_LOCATE_ARGS_LOG" ]; then
  printf 'tmux %s\\n' "$*" >> "$USAGE_PULSE_LOCATE_ARGS_LOG"
fi
printf 's01\\t501\\t/home/user/project\\t5\\tOC | pane one\\ns02\\t601\\t/home/user/other\\t6\\tOC | pane two\\n'
`

const fakeLookupPsScript = `#!/bin/sh
if [ -n "$USAGE_PULSE_LOCATE_ARGS_LOG" ]; then
  printf 'ps %s\\n' "$*" >> "$USAGE_PULSE_LOCATE_ARGS_LOG"
fi
case "$*" in
  'ax -o pid=,ppid='*)
    printf '  501 1\\n4242 501\\n4243 4242\\n555 1\\n601 1\\n'
    ;;
  'ax -o pid=,tty='*)
    printf '%s\\n' "$USAGE_PULSE_LOCATE_PS_TTY_ROWS"
    ;;
esac
`

const installLocalLookupShims = async (params: { psTtyRows: string }) => {
  const { psTtyRows } = params
  const homeDir = await mkdtemp(join(tmpdir(), 'usage-pulse-locate-home-'))
  const binDir = await mkdtemp(join(tmpdir(), 'usage-pulse-locate-bin-'))
  const argsLogPath = join(binDir, 'args.log')
  const originalHome = process.env.HOME
  const originalPath = process.env.PATH
  const originalArgsLog = process.env.USAGE_PULSE_LOCATE_ARGS_LOG
  const originalPsTtyRows = process.env.USAGE_PULSE_LOCATE_PS_TTY_ROWS
  const userBinDir = join(homeDir, '.local', 'bin')

  await mkdir(userBinDir, { recursive: true })
  await writeFile(join(userBinDir, 'tmux'), fakeLookupTmuxScript, 'utf8')
  await writeFile(join(binDir, 'ps'), fakeLookupPsScript, 'utf8')
  await chmod(join(userBinDir, 'tmux'), 0o755)
  await chmod(join(binDir, 'ps'), 0o755)
  process.env.HOME = homeDir
  process.env.PATH = binDir
  process.env.USAGE_PULSE_LOCATE_ARGS_LOG = argsLogPath
  process.env.USAGE_PULSE_LOCATE_PS_TTY_ROWS = psTtyRows

  return {
    argsLogPath,
    restoreEnvironment: async () => {
      if (originalHome === undefined) {
        delete process.env.HOME
      } else {
        process.env.HOME = originalHome
      }

      if (originalArgsLog === undefined) {
        delete process.env.USAGE_PULSE_LOCATE_ARGS_LOG
      } else {
        process.env.USAGE_PULSE_LOCATE_ARGS_LOG = originalArgsLog
      }

      if (originalPsTtyRows === undefined) {
        delete process.env.USAGE_PULSE_LOCATE_PS_TTY_ROWS
      } else {
        process.env.USAGE_PULSE_LOCATE_PS_TTY_ROWS = originalPsTtyRows
      }

      process.env.PATH = originalPath
      await rm(binDir, { force: true, recursive: true })
      await rm(homeDir, { force: true, recursive: true })
    },
  }
}

const installBinarylessLookupPath = async () => {
  const binDir = await mkdtemp(join(tmpdir(), 'usage-pulse-locate-absent-'))
  const originalPath = process.env.PATH

  process.env.PATH = binDir

  return {
    restoreEnvironment: async () => {
      process.env.PATH = originalPath
      await rm(binDir, { force: true, recursive: true })
    },
  }
}

describe('SessionsFocusTmuxLocateService', () => {
  const service = new SessionsFocusTmuxLocateService()

  it('parses tmux list-panes rows', () => {
    const paneRows = service.parsePaneRows({
      stdout: 's01\t501\t/home/user/project\t1788357898\ns02\t502\t/home/user/other\t1788367210\n\n',
    })

    expect(paneRows).toEqual([
      {
        paneCurrentPath: '/home/user/project',
        panePid: 501,
        paneTitle: '',
        sessionActivityAtSec: 1788357898,
        sessionName: 's01',
      },
      {
        paneCurrentPath: '/home/user/other',
        panePid: 502,
        paneTitle: '',
        sessionActivityAtSec: 1788367210,
        sessionName: 's02',
      },
    ])
  })

  it('parses the pane title column of tmux list-panes rows', () => {
    const paneRows = service.parsePaneRows({
      stdout: 'usage-pulse\t33312\t/Users/milos/code/usage-pulse\t100\tOC | Local vs remote session focus\n',
    })

    expect(paneRows).toEqual([
      {
        paneCurrentPath: '/Users/milos/code/usage-pulse',
        panePid: 33312,
        paneTitle: 'OC | Local vs remote session focus',
        sessionActivityAtSec: 100,
        sessionName: 'usage-pulse',
      },
    ])
  })

  it('drops malformed tmux pane rows', () => {
    const paneRows = service.parsePaneRows({
      stdout: '\t501\t/home/user/project\t1788357898\nbad\tzero\t/x\t0\nbad2\t9\t/x\t\n',
    })

    expect(paneRows).toEqual([
      { paneCurrentPath: '/x', panePid: 9, paneTitle: '', sessionActivityAtSec: 0, sessionName: 'bad2' },
    ])
  })

  it('parses the pid and ppid columns of a full process list', () => {
    const processRows = service.parseProcessRows({ stdout: '  501 4242\n502 1\nnot a row\n' })

    expect(processRows).toEqual([
      { pid: 501, ppid: 4242 },
      { pid: 502, ppid: 1 },
    ])
  })

  it('parses the pid and tty columns of a full process list', () => {
    const processTtyRows = service.parseProcessTtyRows({ stdout: '  501 ttys009\n502 ??\n' })

    expect(processTtyRows).toEqual([
      { pid: 501, tty: 'ttys009' },
      { pid: 502, tty: '??' },
    ])
  })

  it('parses the tmux client tty list', () => {
    const clientTtys = service.parseTtyList({ stdout: '/dev/ttys009\n/dev/ttys010\n\n' })

    expect(clientTtys).toEqual(['/dev/ttys009', '/dev/ttys010'])
  })

  it('collects the ancestor pids up to init', () => {
    const parentByPid = new Map([
      [4242, 501],
      [501, 502],
      [502, 1],
    ])

    expect(service.resolveAncestorPids({ parentByPid, pid: 4242 })).toEqual(new Set([4242, 501, 502]))
  })

  it('stops the ancestor walk after the configured hop limit', () => {
    const parentByPid = new Map(
      [100, 99, 98, 97, 96, 95, 94, 93, 92, 91, 90, 89, 88, 87].map((pid, index, pids) => {
        return [pid, pids[index + 1] ?? 1]
      }),
    )

    expect(service.resolveAncestorPids({ parentByPid, pid: 100 })).toEqual(
      new Set([100, 99, 98, 97, 96, 95, 94, 93, 92, 91, 90, 89]),
    )
  })

  it('matches the tmux pane whose pane pid is an ancestor of the session pid', () => {
    const paneRows = [
      {
        paneCurrentPath: '/home/user/project',
        panePid: 501,
        paneTitle: '',
        sessionActivityAtSec: 1,
        sessionName: 's01',
      },
      {
        paneCurrentPath: '/home/user/other',
        panePid: 502,
        paneTitle: '',
        sessionActivityAtSec: 2,
        sessionName: 's02',
      },
    ]

    expect(service.resolveSessionNameByPid({ ancestorPids: new Set([4242, 501]), paneRows })).toBe('s01')
  })

  it('falls back to the most recently active pane whose cwd matches', () => {
    const paneRows = [
      {
        paneCurrentPath: '/home/user/project',
        panePid: 501,
        paneTitle: '',
        sessionActivityAtSec: 10,
        sessionName: 's01',
      },
      {
        paneCurrentPath: '/home/user/project',
        panePid: 502,
        paneTitle: '',
        sessionActivityAtSec: 20,
        sessionName: 's02',
      },
      {
        paneCurrentPath: '/home/user/other',
        panePid: 503,
        paneTitle: '',
        sessionActivityAtSec: 30,
        sessionName: 's03',
      },
    ]

    expect(service.resolveSessionNameByCwd({ cwd: '/home/user/project', paneRows })).toBe('s02')
    expect(service.resolveSessionNameByCwd({ cwd: '', paneRows })).toBe(undefined)
    expect(service.resolveSessionNameByCwd({ cwd: '/home/user/missing', paneRows })).toBe(undefined)
  })

  it('matches the pane whose title contains the session name within the same cwd', () => {
    const paneRows = [
      {
        paneCurrentPath: '/Users/milos/code/usage-pulse',
        panePid: 33312,
        paneTitle: 'OC | Local vs remote session focus',
        sessionActivityAtSec: 10,
        sessionName: 'usage-pulse',
      },
      {
        paneCurrentPath: '/Users/milos/code/usage-pulse',
        panePid: 83309,
        paneTitle: 'OC | Red progress at 100% usage',
        sessionActivityAtSec: 5,
        sessionName: 'usage-pulse01',
      },
    ]

    expect(
      service.resolveSessionNameByTitle({
        cwd: '/Users/milos/code/usage-pulse',
        name: 'Red progress at 100% usage',
        paneRows,
      }),
    ).toBe('usage-pulse01')
    expect(
      service.resolveSessionNameByTitle({
        cwd: '/Users/milos/code/usage-pulse',
        name: 'Local vs remote session focus',
        paneRows,
      }),
    ).toBe('usage-pulse')
    expect(
      service.resolveSessionNameByTitle({ cwd: '/Users/milos/code/usage-pulse', name: 'missing title', paneRows }),
    ).toBe(undefined)
    expect(
      service.resolveSessionNameByTitle({
        cwd: '/Users/milos/code/other-project',
        name: 'Red progress at 100% usage',
        paneRows,
      }),
    ).toBe(undefined)
    expect(service.resolveSessionNameByTitle({ cwd: '/Users/milos/code/usage-pulse', name: '', paneRows })).toBe(
      undefined,
    )
  })

  it('picks the most recently active pane when several share the same title', () => {
    const paneRows = [
      {
        paneCurrentPath: '/home/user/project',
        panePid: 501,
        paneTitle: 'OC | shared title',
        sessionActivityAtSec: 10,
        sessionName: 's01',
      },
      {
        paneCurrentPath: '/home/user/project',
        panePid: 502,
        paneTitle: 'OC | shared title',
        sessionActivityAtSec: 20,
        sessionName: 's02',
      },
    ]

    expect(service.resolveSessionNameByTitle({ cwd: '/home/user/project', name: 'shared title', paneRows })).toBe('s02')
  })
})

describe.skipIf(osUtil.resolvePlatform() === OS.WINDOWS)(
  'SessionsFocusTmuxLocateService local tmux lookup [contract supplement]',
  () => {
    it('resolves the local tmux session through the user bin dirs missing from a packaged app PATH', async () => {
      const homeDir = await mkdtemp(join(tmpdir(), 'usage-pulse-tmux-home-'))
      const originalHome = process.env.HOME
      const originalPath = process.env.PATH
      const userBinDir = join(homeDir, '.local', 'bin')

      await mkdir(userBinDir, { recursive: true })
      await writeFile(join(userBinDir, 'tmux'), fakeTmuxScript, 'utf8')
      await chmod(join(userBinDir, 'tmux'), 0o755)
      process.env.HOME = homeDir
      process.env.PATH = '/usr/bin:/bin:/usr/sbin:/sbin'

      try {
        const sessionName = await new SessionsFocusTmuxLocateService().resolveLocalSessionName({
          cwd: '/home/user/project',
        })

        expect(sessionName).toBe('s09')
      } finally {
        if (originalHome === undefined) {
          delete process.env.HOME
        } else {
          process.env.HOME = originalHome
        }

        process.env.PATH = originalPath
        await rm(homeDir, { force: true, recursive: true })
      }
    })
  },
)

describe('SessionsFocusTmuxLocateService batch lookups [contract supplement]', () => {
  const service = new SessionsFocusTmuxLocateService()

  it('resolves the tmux session of every pid hosted by a pane and leaves the others out', async () => {
    const shim = await installLocalLookupShims({ psTtyRows: '' })

    try {
      const sessionNameByPid = await service.resolveLocalSessionNamesByPids({ pids: [4243, 4242, 555] })

      expect(sessionNameByPid).toEqual(
        new Map([
          [4243, 's01'],
          [4242, 's01'],
        ]),
      )
    } finally {
      await shim.restoreEnvironment()
    }
  })

  it('spawns neither tmux nor ps when there is no pid to resolve', async () => {
    const shim = await installLocalLookupShims({ psTtyRows: '' })

    try {
      await expect(service.resolveLocalSessionNamesByPids({ pids: [] })).resolves.toEqual(new Map())
      await expect(readFile(shim.argsLogPath, 'utf8')).rejects.toThrow()
    } finally {
      await shim.restoreEnvironment()
    }
  })

  it('keeps the pids that hold a terminal and drops the detached markers of both platforms', async () => {
    const shim = await installLocalLookupShims({ psTtyRows: '  501 ttys009\n502 ??\n601 ?\n701 pts/0\n' })

    try {
      const ttyPids = await service.resolveLocalTtyPids({ pids: [501, 502, 601, 701, 999] })

      expect(ttyPids).toEqual(new Set([501, 701]))
    } finally {
      await shim.restoreEnvironment()
    }
  })

  it('reports no terminal pid when the process list cannot be read', async () => {
    const shim = await installBinarylessLookupPath()

    try {
      await expect(service.resolveLocalTtyPids({ pids: [501] })).resolves.toEqual(new Set())
    } finally {
      await shim.restoreEnvironment()
    }
  })
})
