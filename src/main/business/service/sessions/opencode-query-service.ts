import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'

import { config } from '#src/main/util/config'
import { constant } from '#src/main/util/constant'
import { httpUtil } from '#src/main/util/http-util'
import { errorUtil } from '#src/shared/util/error-util'

const openCodeServiceFileSchema = z.object({
  password: z.string(),
  url: z.string(),
})

const openCodeActiveIdsSchema = z.object({ data: z.record(z.string(), z.unknown()).catch({}) }).catch({ data: {} })

const openCodeSessionListEntrySchema = z.object({
  id: z.string(),
  parentID: z.string().optional(),
})

const openCodeSessionsListEnvelopeSchema = z.looseObject({ data: z.array(z.unknown()) })

const openCodeMissingSessionEnvelopeSchema = z.object({ data: z.record(z.string(), z.unknown()) })

type OpenCodeSessionListEntry = z.infer<typeof openCodeSessionListEntrySchema>

export class SessionsOpenCodeQueryService {
  protected readonly _homeDir: string

  constructor(params: { homeDir: string } = { homeDir: homedir() }) {
    const { homeDir } = params
    this._homeDir = homeDir
  }

  async fetchSessions(): Promise<
    | {
        active: unknown
        forms: unknown[]
        permissions: unknown[]
        sessions: unknown
      }
    | undefined
  > {
    try {
      return await this._fetchSessions()
    } catch {
      return undefined
    }
  }

  async interruptSession(params: { sessionId: string }): Promise<void> {
    const { sessionId } = params

    try {
      const service = await this._readServiceFile()

      await httpUtil.fetchJson({
        headers: this._resolveAuthorizationHeaders({ password: service.password }),
        method: 'POST',
        timeoutMs: constant.sessions.opencodeQuery.timeoutMs,
        url: this._resolveInterruptUrl({ serviceUrl: service.url, sessionId }),
      })
    } catch (error) {
      throw new Error(`stopping the local OpenCode session '${sessionId}' failed: ${errorUtil.resolveMessage(error)}`)
    }
  }

  protected async _fetchSessions(): Promise<{
    active: unknown
    forms: unknown[]
    permissions: unknown[]
    sessions: unknown
  }> {
    const service = await this._readServiceFile()
    const headers = this._resolveAuthorizationHeaders({ password: service.password })
    const [sessions, active] = await Promise.all([
      httpUtil.fetchJson({
        headers,
        timeoutMs: constant.sessions.opencodeQuery.timeoutMs,
        url: this._resolveSessionsListUrl({ serviceUrl: service.url }),
      }),
      httpUtil.fetchJson({
        headers,
        timeoutMs: constant.sessions.opencodeQuery.timeoutMs,
        url: `${service.url}${constant.sessions.opencodeQuery.activePath}`,
      }),
    ])
    const activeSessionIds = this._resolveActiveSessionIds({ active })
    const missingSessionIds = this._resolveMissingSessionIds({ activeSessionIds, sessions })
    const [forms, permissions, recoveredEntries] = await Promise.all([
      this._fetchWaitingEntries({
        headers,
        pathSuffix: constant.sessions.opencodeQuery.formPathSuffix,
        serviceUrl: service.url,
        sessionIds: activeSessionIds,
      }),
      this._fetchWaitingEntries({
        headers,
        pathSuffix: constant.sessions.opencodeQuery.permissionPathSuffix,
        serviceUrl: service.url,
        sessionIds: activeSessionIds,
      }),
      this._fetchMissingSessionEntries({
        headers,
        serviceUrl: service.url,
        sessionIds: missingSessionIds,
      }),
    ])

    return {
      active,
      forms,
      permissions,
      sessions: this._appendRecoveredEntries({ recoveredEntries, sessions }),
    }
  }

  protected _resolveSessionsListUrl(params: { serviceUrl: string }): string {
    const { serviceUrl } = params

    return `${serviceUrl}${constant.sessions.opencodeQuery.sessionsPath}?limit=${String(
      constant.sessions.opencodeQuery.sessionsLimit,
    )}`
  }

  protected _resolveActiveSessionIds(params: { active: unknown }): string[] {
    const { active } = params
    const parsedActive = openCodeActiveIdsSchema.parse(active)

    return Object.keys(parsedActive.data)
  }

  protected _resolveMissingSessionIds(params: { activeSessionIds: string[]; sessions: unknown }): string[] {
    const { activeSessionIds, sessions } = params
    const parsedEnvelope = openCodeSessionsListEnvelopeSchema.safeParse(sessions)

    if (!parsedEnvelope.success) {
      return []
    }

    const listEntries = this._resolveSessionListEntries({ rawEntries: parsedEnvelope.data.data })
    const presentSessionIds = new Set(
      listEntries.map((entry) => {
        return entry.id
      }),
    )
    const absentActiveSessionIds = activeSessionIds.filter((sessionId) => {
      return !presentSessionIds.has(sessionId)
    })
    const missingAncestorIds = this._resolveMissingAncestorIds({ activeSessionIds, listEntries, presentSessionIds })

    return [...new Set([...absentActiveSessionIds, ...missingAncestorIds])].slice(
      0,
      constant.sessions.opencodeQuery.missingSessionLookupLimit,
    )
  }

  protected _resolveSessionListEntries(params: { rawEntries: unknown[] }): OpenCodeSessionListEntry[] {
    const { rawEntries } = params

    return rawEntries.flatMap((rawEntry) => {
      const parsedEntry = openCodeSessionListEntrySchema.safeParse(rawEntry)

      if (!parsedEntry.success) {
        return []
      }

      return [parsedEntry.data]
    })
  }

  protected _resolveMissingAncestorIds(params: {
    activeSessionIds: string[]
    listEntries: OpenCodeSessionListEntry[]
    presentSessionIds: Set<string>
  }): string[] {
    const { activeSessionIds, listEntries, presentSessionIds } = params
    const parentIDById = new Map(
      listEntries.map((entry): [string, string | undefined] => {
        return [entry.id, entry.parentID]
      }),
    )

    return listEntries
      .filter((entry) => {
        return activeSessionIds.includes(entry.id)
      })
      .flatMap((entry) => {
        return this._resolveMissingAncestorId({
          depth: 0,
          entryId: entry.id,
          parentIDById,
          presentSessionIds,
          visited: new Set<string>(),
        })
      })
  }

  protected _resolveMissingAncestorId(params: {
    depth: number
    entryId: string
    parentIDById: Map<string, string | undefined>
    presentSessionIds: Set<string>
    visited: Set<string>
  }): string[] {
    const { depth, entryId, parentIDById, presentSessionIds, visited } = params
    const parentID = parentIDById.get(entryId)

    if (parentID === undefined) {
      return []
    }

    if (depth >= constant.sessions.opencodeQuery.maxParentDepth) {
      return []
    }

    if (!presentSessionIds.has(parentID)) {
      return [parentID]
    }

    if (visited.has(parentID)) {
      return []
    }

    return this._resolveMissingAncestorId({
      depth: depth + 1,
      entryId: parentID,
      parentIDById,
      presentSessionIds,
      visited: new Set([...visited, parentID]),
    })
  }

  protected async _fetchMissingSessionEntries(params: {
    headers: Record<string, string>
    serviceUrl: string
    sessionIds: string[]
  }): Promise<unknown[]> {
    const { headers, serviceUrl, sessionIds } = params
    const envelopes = await Promise.all(
      sessionIds.map((sessionId) => {
        return this._fetchMissingSessionEnvelope({ headers, serviceUrl, sessionId })
      }),
    )

    return envelopes.flatMap((envelope) => {
      return envelope ?? []
    })
  }

  protected async _fetchMissingSessionEnvelope(params: {
    headers: Record<string, string>
    serviceUrl: string
    sessionId: string
  }): Promise<unknown[] | undefined> {
    const { headers, serviceUrl, sessionId } = params

    try {
      const parsedEnvelope = await httpUtil.fetchJson({
        headers,
        timeoutMs: constant.sessions.opencodeQuery.timeoutMs,
        url: `${serviceUrl}${constant.sessions.opencodeQuery.sessionPathPrefix}/${sessionId}`,
      })

      return this._resolveMissingSessionEnvelopeEntries({ envelope: parsedEnvelope })
    } catch {
      return undefined
    }
  }

  protected _resolveMissingSessionEnvelopeEntries(params: { envelope: unknown }): unknown[] {
    const { envelope } = params
    const parsedEnvelope = openCodeMissingSessionEnvelopeSchema.safeParse(envelope)

    if (!parsedEnvelope.success) {
      return []
    }

    return [parsedEnvelope.data.data]
  }

  protected _appendRecoveredEntries(params: { recoveredEntries: unknown[]; sessions: unknown }): unknown {
    const { recoveredEntries, sessions } = params
    const parsedEnvelope = openCodeSessionsListEnvelopeSchema.safeParse(sessions)

    if (!parsedEnvelope.success || recoveredEntries.length === 0) {
      return sessions
    }

    return { ...parsedEnvelope.data, data: [...parsedEnvelope.data.data, ...recoveredEntries] }
  }

  protected async _fetchWaitingEntries(params: {
    headers: Record<string, string>
    pathSuffix: string
    serviceUrl: string
    sessionIds: string[]
  }): Promise<unknown[]> {
    const { headers, pathSuffix, serviceUrl, sessionIds } = params
    const envelopes = await Promise.all(
      sessionIds.map((sessionId) => {
        return this._fetchWaitingEnvelope({ headers, pathSuffix, serviceUrl, sessionId })
      }),
    )

    return envelopes.flatMap((envelope) => {
      return envelope ?? []
    })
  }

  protected async _fetchWaitingEnvelope(params: {
    headers: Record<string, string>
    pathSuffix: string
    serviceUrl: string
    sessionId: string
  }): Promise<unknown[] | undefined> {
    const { headers, pathSuffix, serviceUrl, sessionId } = params

    try {
      const parsedEnvelope = await httpUtil.fetchJson({
        headers,
        timeoutMs: constant.sessions.opencodeQuery.timeoutMs,
        url: `${serviceUrl}${constant.sessions.opencodeQuery.sessionPathPrefix}/${sessionId}${pathSuffix}`,
      })

      return this._resolveWaitingEnvelopeEntries({ envelope: parsedEnvelope })
    } catch {
      return undefined
    }
  }

  protected _resolveWaitingEnvelopeEntries(params: { envelope: unknown }): unknown[] {
    const { envelope } = params
    const parsedEnvelope = z
      .object({ data: z.array(z.unknown()).catch([]) })
      .catch({ data: [] })
      .safeParse(envelope)

    if (!parsedEnvelope.success) {
      return []
    }

    return parsedEnvelope.data.data
  }

  protected async _readServiceFile(): Promise<z.infer<typeof openCodeServiceFileSchema>> {
    const filePath = join(this._resolveStateHomeDir(), ...constant.sessions.opencodeQuery.serviceFilePathSegments)
    const content = await readFile(filePath, 'utf8')
    const parsedService = openCodeServiceFileSchema.safeParse(JSON.parse(content))

    if (!parsedService.success) {
      throw new Error('opencode service.json is missing the url or the password')
    }

    return parsedService.data
  }

  protected _resolveStateHomeDir(): string {
    if (config.xdg.stateHome !== undefined) {
      return config.xdg.stateHome
    }

    return join(this._homeDir, '.local', 'state')
  }

  protected _resolveInterruptUrl(params: { serviceUrl: string; sessionId: string }): string {
    const { serviceUrl, sessionId } = params

    return `${serviceUrl}${constant.sessions.opencodeQuery.sessionPathPrefix}/${sessionId}${constant.sessions.opencodeQuery.interruptPathSuffix}`
  }

  protected _resolveAuthorizationHeaders(params: { password: string }): Record<string, string> {
    const { password } = params

    return Object.fromEntries([['Authorization', this._resolveAuthorizationHeader({ password })]])
  }

  protected _resolveAuthorizationHeader(params: { password: string }): string {
    const { password } = params
    const credentials = `${constant.sessions.opencodeQuery.authUser}:${password}`

    return `Basic ${Buffer.from(credentials).toString('base64')}`
  }
}
