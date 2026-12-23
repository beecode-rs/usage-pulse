// Supplements the contract yaml of SessionsProcessService with the child-process
// choreography of the cwd-to-pid resolution: the lsof pid lines feed a most
// recent first ordering through the ps start time, a pid whose start time cannot
// be read ranks last, and an empty lsof result yields no pid. The fake lsof and
// ps below are the only binaries on PATH, so the macOS branch is the one under
// test and the suite is skipped elsewhere.

import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { SessionsProcessService } from '#src/main/business/service/sessions/process-service'
import { osUtil } from '#src/main/util/os-util'
import { OS } from '#src/shared/business/enum/os-enum'

const fakeLsofScript = `#!/bin/sh
printf '%s\\n' "$USAGE_PULSE_PROCESS_LSOF_PIDS"
`

const fakePsScript = `#!/bin/sh
pid="$4"
case "$pid" in
  501) printf 'Wed Dec 23 00:10:00 2026\\n' ;;
  502) printf 'Wed Dec 23 00:30:00 2026\\n' ;;
  503) printf 'Wed Dec 23 00:30:00 2026\\n' ;;
  *) exit 1 ;;
esac
`

const installCwdShims = async (params: { lsofPids: string }) => {
  const { lsofPids } = params
  const binDir = await mkdtemp(join(tmpdir(), 'usage-pulse-process-bin-'))
  const originalPath = process.env.PATH
  const originalLsofPids = process.env.USAGE_PULSE_PROCESS_LSOF_PIDS

  await writeFile(join(binDir, 'lsof'), fakeLsofScript, 'utf8')
  await writeFile(join(binDir, 'ps'), fakePsScript, 'utf8')
  await chmod(join(binDir, 'lsof'), 0o755)
  await chmod(join(binDir, 'ps'), 0o755)
  process.env.PATH = binDir
  process.env.USAGE_PULSE_PROCESS_LSOF_PIDS = lsofPids

  return {
    restoreEnvironment: async () => {
      if (originalLsofPids === undefined) {
        delete process.env.USAGE_PULSE_PROCESS_LSOF_PIDS
      } else {
        process.env.USAGE_PULSE_PROCESS_LSOF_PIDS = originalLsofPids
      }

      process.env.PATH = originalPath
      await rm(binDir, { force: true, recursive: true })
    },
  }
}

describe.skipIf(osUtil.resolvePlatform() !== OS.MACOS)('SessionsProcessService cwd pids [contract supplement]', () => {
  const service = new SessionsProcessService()

  it('orders the processes of a directory by their start time, most recent first', async () => {
    const shim = await installCwdShims({ lsofPids: 'p501\np502\np503' })

    try {
      await expect(service.resolveRecentPidsByCwd({ cwd: '/Users/user/project' })).resolves.toEqual([502, 503, 501])
    } finally {
      await shim.restoreEnvironment()
    }
  })

  it('ranks a process whose start time cannot be read after the dated ones', async () => {
    const shim = await installCwdShims({ lsofPids: 'p504\np501' })

    try {
      await expect(service.resolveRecentPidsByCwd({ cwd: '/Users/user/project' })).resolves.toEqual([501, 504])
    } finally {
      await shim.restoreEnvironment()
    }
  })

  it('yields no pid when no process runs in the directory', async () => {
    const shim = await installCwdShims({ lsofPids: '' })

    try {
      await expect(service.resolveRecentPidsByCwd({ cwd: '/Users/user/empty' })).resolves.toEqual([])
    } finally {
      await shim.restoreEnvironment()
    }
  })
})
