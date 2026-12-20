import { singletonPattern } from '@beecode/msh-util'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import { SessionsClaudeSubagentParserService } from '#src/main/business/service/sessions/claude-subagent-parser-service'
import { SessionsOpenCodeParserService } from '#src/main/business/service/sessions/opencode-parser-service'
import { SessionsParserService } from '#src/main/business/service/sessions/parser-service'
import { constant } from '#src/main/util/constant'
import { type SessionInfo, type SessionSnapshot, type UnreachableHost } from '#src/shared/business/model/session-model'
import { type SshHostConfig } from '#src/shared/business/model/settings-model'
import { errorUtil } from '#src/shared/util/error-util'

const execFileAsync = promisify(execFile)

export type SshTarget = {
  destination: string
  port?: number
  user?: string
}

type SshHostFetchResult = {
  errorMessage?: string
  host: SshHostConfig
  sessions: SessionInfo[]
}

type SshSessionsFetchResult = {
  errorMessage?: string
  sessions: SessionInfo[]
}

type SshHostCacheEntry = {
  fetchedAt: number
  fingerprint: string
  result: SshHostFetchResult
}

export class _SessionsSshService {
  protected readonly _cacheById = new Map<string, SshHostCacheEntry>()

  protected readonly _inFlightById = new Map<string, Promise<SshHostFetchResult>>()

  protected readonly _claudeSubagentParserService = new SessionsClaudeSubagentParserService()

  protected readonly _openCodeParserService = new SessionsOpenCodeParserService()

  async listRemoteSessions(params: {
    hosts: SshHostConfig[]
    isCacheSkipped?: boolean
  }): Promise<SshHostFetchResult[]> {
    const { hosts, isCacheSkipped } = params
    const enabledHosts = hosts.filter((host) => {
      return host.isEnabled
    })

    this._pruneCache({ hosts: enabledHosts })

    return await Promise.all(
      enabledHosts.map((host) => {
        return this._resolveHostResult({ host, isCacheSkipped })
      }),
    )
  }

  mergeSessionSnapshots(params: {
    localSnapshot: SessionSnapshot
    remoteResults: SshHostFetchResult[]
  }): SessionSnapshot {
    const { localSnapshot, remoteResults } = params
    const remoteSessions = remoteResults.flatMap((remoteResult) => {
      return remoteResult.sessions.map((session) => {
        return { ...session, hostId: remoteResult.host.id, hostLabel: remoteResult.host.url }
      })
    })
    const unreachableHosts: UnreachableHost[] = remoteResults
      .filter((remoteResult) => {
        return remoteResult.errorMessage !== undefined
      })
      .map((remoteResult) => {
        return {
          errorMessage: remoteResult.errorMessage ?? '',
          hostId: remoteResult.host.id,
          hostLabel: remoteResult.host.url,
        }
      })

    return {
      fetchedAt: Date.now(),
      sessions: new SessionsParserService().sortSessions({
        sessions: [...localSnapshot.sessions, ...remoteSessions],
      }),
      unreachableHosts,
    }
  }

  execCommand(params: { command: string; target: SshTarget; timeoutMs: number }): Promise<string> {
    return this._execSshCommand(params)
  }

  async interruptSession(params: { host: SshHostConfig; sessionId: string }): Promise<void> {
    const { host, sessionId } = params
    const target = this._parseHostUrl({ url: host.url })

    if (target === undefined) {
      throw new Error(`'${host.url}' is not a valid ssh host url`)
    }

    const command = this._resolveInterruptCommand({ sessionId })

    try {
      await this._execSshCommand({
        command,
        target,
        timeoutMs: constant.sessions.ssh.interruptTimeoutMs,
      })
    } catch (error) {
      throw new Error(
        `stopping the OpenCode session '${sessionId}' on '${host.url}' failed: ${this._resolveSshErrorMessage(error)}`,
      )
    }
  }

  parseHostUrl(params: { url: string }): SshTarget | undefined {
    return this._parseHostUrl(params)
  }

  async testHost(params: { url: string }): Promise<void> {
    const { url } = params
    const target = this._parseHostUrl({ url })

    if (target === undefined) {
      throw new Error(`'${url}' is not a valid ssh host url`)
    }

    try {
      await this._execSshCommand({
        command: constant.sessions.ssh.remoteProbeCommand,
        target,
        timeoutMs: constant.sessions.ssh.testTimeoutMs,
      })
    } catch (error) {
      throw new Error(`connecting to '${url}' failed: ${this._resolveSshErrorMessage(error)}`)
    }
  }

  protected async _resolveHostResult(params: {
    host: SshHostConfig
    isCacheSkipped?: boolean
  }): Promise<SshHostFetchResult> {
    const { host, isCacheSkipped } = params
    const fingerprint = this._resolveHostFingerprint({ host })
    const cachedResult = this._resolveFreshCacheResult({
      cacheEntry: this._cacheById.get(host.id),
      fingerprint,
      isCacheSkipped,
    })

    if (cachedResult !== undefined) {
      return cachedResult
    }

    const inFlight = this._inFlightById.get(host.id)

    if (inFlight !== undefined) {
      return inFlight
    }

    return await this._startHostFetch({ fingerprint, host })
  }

  protected _resolveFreshCacheResult(params: {
    cacheEntry: SshHostCacheEntry | undefined
    fingerprint: string
    isCacheSkipped?: boolean
  }): SshHostFetchResult | undefined {
    const { cacheEntry, fingerprint, isCacheSkipped } = params

    if (isCacheSkipped) {
      return undefined
    }

    if (cacheEntry === undefined) {
      return undefined
    }

    if (cacheEntry.fingerprint !== fingerprint) {
      return undefined
    }

    if (Date.now() - cacheEntry.fetchedAt >= constant.sessions.ssh.hostCacheTtlMs) {
      return undefined
    }

    return cacheEntry.result
  }

  protected async _startHostFetch(params: { fingerprint: string; host: SshHostConfig }): Promise<SshHostFetchResult> {
    const { fingerprint, host } = params
    const trackedPromise = this._fetchHostResult({ host })
      .then((result) => {
        this._cacheById.set(host.id, {
          fetchedAt: Date.now(),
          fingerprint,
          result,
        })

        return result
      })
      .finally(() => {
        this._inFlightById.delete(host.id)
      })

    this._inFlightById.set(host.id, trackedPromise)

    return await trackedPromise
  }

  protected async _fetchHostResult(params: { host: SshHostConfig }): Promise<SshHostFetchResult> {
    const { host } = params
    const target = this._parseHostUrl({ url: host.url })

    if (target === undefined) {
      return {
        errorMessage: `'${host.url}' is not a valid ssh host url`,
        host,
        sessions: [],
      }
    }

    const [claudeResult, openCodeResult] = await Promise.all([
      this._fetchHostClaudeResult({ host, target }),
      this._fetchHostOpenCodeSessions({ host, target }),
    ])

    return {
      errorMessage: this._resolveFetchErrorMessage({ claudeResult, openCodeResult }),
      host,
      sessions: [...claudeResult.sessions, ...openCodeResult.sessions],
    }
  }

  protected async _fetchHostClaudeResult(params: {
    host: SshHostConfig
    target: SshTarget
  }): Promise<SshSessionsFetchResult> {
    const { host, target } = params

    try {
      const stdout = await this._execSshCommand({
        command: constant.sessions.ssh.remoteAgentsCommand,
        target,
        timeoutMs: constant.sessions.ssh.claudeQueryTimeoutMs,
      })
      const { agentsStdout, rawBySessionId } = this._claudeSubagentParserService.parseRemoteEnvelope({ stdout })
      const sessions = new SessionsParserService().parseSessionEntries({ stdout: agentsStdout })

      return {
        sessions: this._claudeSubagentParserService.enrichSessions({ rawBySessionId, sessions }),
      }
    } catch (error) {
      return {
        errorMessage: `connecting to '${host.url}' failed: ${this._resolveSshErrorMessage(error)}`,
        sessions: [],
      }
    }
  }

  protected async _fetchHostOpenCodeSessions(params: {
    host: SshHostConfig
    target: SshTarget
  }): Promise<SshSessionsFetchResult> {
    const { host, target } = params

    try {
      const stdout = await this._execSshCommand({
        command: constant.sessions.ssh.remoteOpenCodeSessionsCommand,
        target,
        timeoutMs: constant.sessions.ssh.openCodeQueryTimeoutMs,
      })
      const openCodePayload = this._openCodeParserService.parseRemoteEnvelope({ stdout })

      return {
        sessions: this._openCodeParserService.parseSessions({ ...openCodePayload, nowMs: Date.now() }),
      }
    } catch (error) {
      return {
        errorMessage: `opencode query on '${host.url}' failed: ${this._resolveSshErrorMessage(error)}`,
        sessions: [],
      }
    }
  }

  protected async _execSshCommand(params: { command: string; target: SshTarget; timeoutMs: number }): Promise<string> {
    const { command, target, timeoutMs } = params
    const { stdout } = await execFileAsync('ssh', this._buildSshArgs({ command, target }), {
      maxBuffer: constant.sessions.ssh.maxBufferBytes,
      timeout: timeoutMs,
    })

    return stdout
  }

  protected _resolveInterruptCommand(params: { sessionId: string }): string {
    const { sessionId } = params

    if (!constant.sessions.opencodeQuery.sessionIdRegex.test(sessionId)) {
      throw new Error(constant.sessions.opencodeQuery.invalidSessionIdMessage)
    }

    return constant.sessions.ssh.remoteOpenCodeInterruptCommand.replaceAll(
      constant.sessions.opencodeQuery.sessionIdPlaceholder,
      sessionId,
    )
  }

  protected _resolveFetchErrorMessage(params: {
    claudeResult: SshSessionsFetchResult
    openCodeResult: SshSessionsFetchResult
  }): string | undefined {
    const { claudeResult, openCodeResult } = params
    const errorMessages = [claudeResult.errorMessage, openCodeResult.errorMessage].filter((errorMessage) => {
      return errorMessage !== undefined
    })

    if (errorMessages.length === 0) {
      return undefined
    }

    return errorMessages.join('; ')
  }

  protected _buildSshArgs(params: { command: string; target: SshTarget }): string[] {
    const { command, target } = params
    const args = [
      '-o',
      'BatchMode=yes',
      '-o',
      `ConnectTimeout=${String(constant.sessions.ssh.connectTimeoutMs / 1000)}`,
      '-o',
      'StrictHostKeyChecking=accept-new',
      '-o',
      'LogLevel=ERROR',
    ]

    if (target.port !== undefined) {
      args.push('-p', String(target.port))
    }

    if (target.user !== undefined) {
      args.push('-l', target.user)
    }

    args.push(target.destination, command)

    return args
  }

  protected _parseHostUrl(params: { url: string }): SshTarget | undefined {
    const { url } = params
    const trimmedUrl = url.trim()

    if (trimmedUrl === '') {
      return undefined
    }

    const target = this._stripSshScheme({ url: trimmedUrl })
    const lastAtIndex = target.lastIndexOf('@')

    if (lastAtIndex === 0) {
      return undefined
    }

    const user = this._resolveSliceBefore({ index: lastAtIndex, value: target })
    const hostAndPort = this._resolveSliceAfter({ index: lastAtIndex, value: target })

    return this._parseHostAndPort({ hostAndPort, user })
  }

  protected _parseHostAndPort(params: { hostAndPort: string; user: string | undefined }): SshTarget | undefined {
    const { hostAndPort, user } = params
    if (hostAndPort === '' || hostAndPort.includes('/') || hostAndPort.startsWith('-')) {
      return undefined
    }

    const lastColonIndex = hostAndPort.lastIndexOf(':')

    if (lastColonIndex < 0) {
      return { destination: hostAndPort, user }
    }

    const destination = hostAndPort.slice(0, lastColonIndex)
    const port = this._resolvePort({ value: hostAndPort.slice(lastColonIndex + 1) })

    if (destination === '' || port === undefined) {
      return undefined
    }

    return { destination, port, user }
  }

  protected _stripSshScheme(params: { url: string }): string {
    const { url } = params
    if (!url.startsWith('ssh://')) {
      return url
    }

    return url.slice('ssh://'.length)
  }

  protected _resolveSliceBefore(params: { index: number; value: string }): string | undefined {
    const { index, value } = params
    if (index <= 0) {
      return undefined
    }

    return value.slice(0, index)
  }

  protected _resolveSliceAfter(params: { index: number; value: string }): string {
    const { index, value } = params
    if (index < 0) {
      return value
    }

    return value.slice(index + 1)
  }

  protected _resolvePort(params: { value: string }): number | undefined {
    const { value } = params
    if (!constant.digitsOnlyRegex.test(value)) {
      return undefined
    }

    const port = Number(value)

    if (port < constant.tcpPort.min || port > constant.tcpPort.max) {
      return undefined
    }

    return port
  }

  protected _pruneCache(params: { hosts: SshHostConfig[] }): void {
    const { hosts } = params
    const hostsById = new Map(
      hosts.map((host) => {
        return [host.id, host]
      }),
    )
    const keptEntries = [...this._cacheById.entries()].filter(([hostId, cacheEntry]) => {
      const host = hostsById.get(hostId)

      return host !== undefined && this._resolveHostFingerprint({ host }) === cacheEntry.fingerprint
    })

    this._cacheById.clear()

    keptEntries.reduce((cache, [hostId, cacheEntry]) => {
      cache.set(hostId, cacheEntry)

      return cache
    }, this._cacheById)
  }

  protected _resolveHostFingerprint(params: { host: SshHostConfig }): string {
    const { host } = params

    return `${host.id}:${host.url}`
  }

  protected _resolveSshErrorMessage(error: unknown): string {
    const stderr = (error as { stderr?: unknown }).stderr

    if (typeof stderr === 'string' && stderr.trim() !== '') {
      return stderr.trim()
    }

    return errorUtil.resolveMessage(error)
  }
}

export const sessionsSshServiceSingleton = singletonPattern(() => {
  return new _SessionsSshService()
})
