import { hostname } from 'node:os'

import { OS } from '#src/shared/business/enum/os-enum'

export const osUtil = {
  resolveHostname: (params: { value: string }): string | undefined => {
    const { value } = params
    const nonEmptyLines = value
      .split('\n')
      .map((line) => {
        return line.trim()
      })
      .filter((line) => {
        return line !== ''
      })

    return nonEmptyLines.at(-1)
  },

  resolveLocalHostnameIfExists: (): string | undefined => {
    try {
      return osUtil.resolveHostname({ value: hostname() })
    } catch {
      return undefined
    }
  },

  resolvePlatform: (): OS => {
    switch (process.platform) {
      case 'darwin': {
        return OS.MACOS
      }

      case 'linux': {
        return OS.LINUX
      }

      case 'win32': {
        return OS.WINDOWS
      }

      default: {
        throw new Error(`Unsupported process.platform value: '${process.platform}'`)
      }
    }
  },
}
