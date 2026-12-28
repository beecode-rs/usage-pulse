import { singletonPattern } from '@beecode/msh-util'
import { app } from 'electron'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'

import { SessionsClaudeSubagentParserService } from '#src/main/business/service/sessions/claude-subagent-parser-service'
import { sessionsMachineHostnameService } from '#src/main/business/service/sessions/machine-hostname-service'
import { SessionsOpenCodeParserService } from '#src/main/business/service/sessions/opencode-parser-service'
import { SessionsParserService } from '#src/main/business/service/sessions/parser-service'
import { constant } from '#src/main/util/constant'
import { osUtil } from '#src/main/util/os-util'
import { OS } from '#src/shared/business/enum/os-enum'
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

type SshHostnameCacheEntry = {
  fingerprint: string
  hostname: string
}

export class _SessionsSshService {
  protected readonly _cacheById = new Map<string, SshHostCacheEntry>()

  protected readonly _destinationByControlSocketPath = new Map<string, string>()

  protected readonly _inFlightById = new Map<string, Promise<SshHostFetchResult>>()

  protected readonly _machineHostnameByHostId = new Map<string, SshHostnameCacheEntry>()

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
      return sessionsMachineHostnameService.stampSessions({
        machineHostname: this._resolveHostMachineHostname({ host: remoteResult.host }),
        sessions: remoteResult.sessions.map((session) => {
          return { ...session, hostId: remoteResult.host.id, hostLabel: remoteResult.host.url }
        }),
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

  async closeControlMasters(): Promise<void> {
    await Promise.all(
      [...this._destinationByControlSocketPath.entries()].map(([controlSocketPath, destination]) => {
        return this._exitControlMaster({ controlSocketPath, destination }).catch(() => {
          return undefined
        })
      }),
    )

    this._destinationByControlSocketPath.clear()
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
      this._cacheHostMachineHostname({ host, target }),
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
      const { agentsStdout, openCodePids, rawBySessionId } = this._claudeSubagentParserService.parseRemoteEnvelope({
        stdout,
      })
      const parserService = new SessionsParserService()
      const sessions = parserService.excludeSessionsByPids({
        pids: openCodePids,
        sessions: parserService.parseSessionEntries({ stdout: agentsStdout }),
      })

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

  protected async _cacheHostMachineHostname(params: { host: SshHostConfig; target: SshTarget }): Promise<void> {
    const { host, target } = params

    if (this._resolveHostMachineHostname({ host }) !== undefined) {
      return
    }

    const machineHostname = await this._fetchHostMachineHostnameIfExists({ target })

    if (machineHostname === undefined) {
      return
    }

    this._machineHostnameByHostId.set(host.id, {
      fingerprint: this._resolveHostFingerprint({ host }),
      hostname: machineHostname,
    })
  }

  protected async _fetchHostMachineHostnameIfExists(params: { target: SshTarget }): Promise<string | undefined> {
    const { target } = params

    try {
      return osUtil.resolveHostname({
        value: await this._execSshCommand({
          command: constant.sessions.ssh.remoteHostnameCommand,
          target,
          timeoutMs: constant.sessions.ssh.hostnameQueryTimeoutMs,
        }),
      })
    } catch {
      return undefined
    }
  }

  protected _resolveHostMachineHostname(params: { host: SshHostConfig }): string | undefined {
    const { host } = params
    const cacheEntry = this._machineHostnameByHostId.get(host.id)

    if (cacheEntry?.fingerprint !== this._resolveHostFingerprint({ host })) {
      return undefined
    }

    return cacheEntry.hostname
  }

  protected async _execSshCommand(params: { command: string; target: SshTarget; timeoutMs: number }): Promise<string> {
    const { command, target, timeoutMs } = params
    const args = await this._buildSshArgs({ command, target })
    const { stdout } = await execFileAsync('ssh', args, {
      maxBuffer: constant.sessions.ssh.maxBufferBytes,
      timeout: timeoutMs,
    })

    return stdout
  }

  protected async _exitControlMaster(params: { controlSocketPath: string; destination: string }): Promise<void> {
    const { controlSocketPath, destination } = params

    await execFileAsync(
      'ssh',
      ['-O', 'exit', '-o', this._controlSocketPathToQuotedOptionArg({ controlSocketPath }), destination],
      {
        timeout: constant.sessions.ssh.controlExitTimeoutMs,
      },
    )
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

  protected async _buildSshArgs(params: { command: string; target: SshTarget }): Promise<string[]> {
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
      '-o',
      `ServerAliveInterval=${String(constant.sessions.ssh.serverAliveIntervalMs / 1000)}`,
      '-o',
      `ServerAliveCountMax=${String(constant.sessions.ssh.serverAliveCountMax)}`,
    ]
    const controlSocketPath = await this._resolveControlSocketPath({ target })

    if (controlSocketPath !== undefined) {
      args.push(
        '-o',
        'ControlMaster=auto',
        '-o',
        this._controlSocketPathToQuotedOptionArg({ controlSocketPath }),
        '-o',
        `ControlPersist=${String(constant.sessions.ssh.controlPersistMs / 1000)}`,
      )
    }

    if (target.port !== undefined) {
      args.push('-p', String(target.port))
    }

    if (target.user !== undefined) {
      args.push('-l', target.user)
    }

    args.push(target.destination, command)

    return args
  }

  protected async _resolveControlSocketPath(params: { target: SshTarget }): Promise<string | undefined> {
    const { target } = params

    if (osUtil.resolvePlatform() === OS.WINDOWS) {
      return undefined
    }

    const controlSocketDir = await this._ensureControlSocketDir()

    if (controlSocketDir === undefined) {
      return undefined
    }

    const controlSocketPath = join(controlSocketDir, this._resolveControlSocketFileName({ target }))

    if (!this._isControlSocketPathWithinLimit({ controlSocketPath })) {
      return undefined
    }

    if (this._hasControlSocketPathReservedChar({ controlSocketPath })) {
      return undefined
    }

    this._storeControlSocketDestination({ controlSocketPath, destination: target.destination })

    return controlSocketPath
  }

  protected _controlSocketPathToQuotedOptionArg(params: { controlSocketPath: string }): string {
    const { controlSocketPath } = params

    return `ControlPath="${controlSocketPath}"`
  }

  protected _hasControlSocketPathReservedChar(params: { controlSocketPath: string }): boolean {
    const { controlSocketPath } = params

    return constant.sessions.ssh.controlSocketPathReservedCharRegex.test(controlSocketPath)
  }

  protected _storeControlSocketDestination(params: { controlSocketPath: string; destination: string }): void {
    const { controlSocketPath, destination } = params

    this._destinationByControlSocketPath.set(controlSocketPath, destination)
  }

  protected _isControlSocketPathWithinLimit(params: { controlSocketPath: string }): boolean {
    const { controlSocketPath } = params
    const limitBytes = constant.sessions.ssh.controlSocketPathLimitBytesByOs[osUtil.resolvePlatform()]

    return Buffer.byteLength(controlSocketPath, 'utf8') < limitBytes
  }

  protected async _ensureControlSocketDir(): Promise<string | undefined> {
    const controlSocketDir = this._resolveControlSocketDir()

    try {
      await mkdir(controlSocketDir, { mode: constant.sessions.ssh.controlSocketDirMode, recursive: true })

      return controlSocketDir
    } catch {
      return undefined
    }
  }

  protected _resolveControlSocketDir(): string {
    return join(app.getPath('userData'), constant.sessions.ssh.controlSocketDirName)
  }

  protected _resolveControlSocketFileName(params: { target: SshTarget }): string {
    const { target } = params
    const hashSource = `${target.user ?? ''}@${target.destination}:${String(
      target.port ?? constant.sessions.ssh.defaultPort,
    )}`
    const hash = createHash('sha256').update(hashSource).digest('hex')

    return `${constant.sessions.ssh.controlSocketPrefix}${hash.slice(0, constant.sessions.ssh.controlSocketHashLength)}`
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
    const keptResultEntries = this._resolveKeptCacheEntries({ cache: this._cacheById, hostsById })
    const keptHostnameEntries = this._resolveKeptCacheEntries({
      cache: this._machineHostnameByHostId,
      hostsById,
    })

    this._cacheById.clear()
    this._machineHostnameByHostId.clear()

    keptResultEntries.forEach(([hostId, cacheEntry]) => {
      this._cacheById.set(hostId, cacheEntry)
    })
    keptHostnameEntries.forEach(([hostId, cacheEntry]) => {
      this._machineHostnameByHostId.set(hostId, cacheEntry)
    })
  }

  protected _resolveKeptCacheEntries<TEntry extends { fingerprint: string }>(params: {
    cache: ReadonlyMap<string, TEntry>
    hostsById: ReadonlyMap<string, SshHostConfig>
  }): [string, TEntry][] {
    const { cache, hostsById } = params

    return [...cache.entries()].filter(([hostId, cacheEntry]) => {
      const host = hostsById.get(hostId)

      return host !== undefined && this._resolveHostFingerprint({ host }) === cacheEntry.fingerprint
    })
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
