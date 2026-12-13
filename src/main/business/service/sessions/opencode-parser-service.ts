import { typeUtil } from '@beecode/msh-util'
import { z } from 'zod'

import { constant } from '#src/main/util/constant'
import { SessionKindMapper } from '#src/shared/business/enum/session-kind-mapper-enum'
import { SessionProviderMapper } from '#src/shared/business/enum/session-provider-mapper-enum'
import { SessionStatusMapper } from '#src/shared/business/enum/session-status-mapper-enum'
import {
  type SessionInfo,
  type SessionSubagentInfo,
  type SessionTranscriptStats,
} from '#src/shared/business/model/session-model'

const openCodeSessionEntrySchema = z.object({
  agent: z.string().catch(''),
  id: z.string(),
  location: z.object({ directory: z.string().catch('') }).catch({ directory: '' }),
  model: z.object({ id: z.string().catch('') }).catch({ id: '' }),
  parentID: z.string().optional(),
  time: z.object({
    archived: z.number().optional(),
    created: z.number(),
    updated: z.number().optional().catch(undefined),
  }),
  title: z.string().catch(''),
  tokens: z
    .object({
      cache: z.object({ read: z.number().catch(0), write: z.number().catch(0) }).catch({ read: 0, write: 0 }),
      input: z.number().catch(0),
      output: z.number().catch(0),
      reasoning: z.number().catch(0),
    })
    .catch({ cache: { read: 0, write: 0 }, input: 0, output: 0, reasoning: 0 }),
})

type OpenCodeSessionEntry = z.infer<typeof openCodeSessionEntrySchema>

type OpenCodeRootAncestor = { kind: 'archived' } | { kind: 'root'; rootId: string } | { kind: 'unresolved' }

type OpenCodeSubagentGroups = {
  orphanEntries: OpenCodeSessionEntry[]
  subagentsByRootId: Map<string, SessionSubagentInfo[]>
}

const openCodeSessionsEnvelopeSchema = z.object({ data: z.array(z.unknown()).catch([]) }).catch({ data: [] })

const openCodeActiveEnvelopeSchema = z.object({ data: z.record(z.string(), z.unknown()).catch({}) }).catch({ data: {} })

const openCodeWaitingEntrySchema = z.object({ sessionID: z.string().catch('') }).catch({ sessionID: '' })

export class SessionsOpenCodeParserService {
  parseSessions(params: {
    active: unknown
    forms?: unknown[]
    nowMs: number
    permissions?: unknown[]
    sessions: unknown
    tuiDirectories?: string[]
  }): SessionInfo[] {
    const { active, forms, nowMs, permissions, sessions } = params
    const tuiDirectories = params.tuiDirectories ?? []
    const activeSessionIds = this._resolveActiveSessionIds({ active })
    const waitingSessionIds = this._resolveWaitingSessionIds({ forms, permissions })
    const entriesById = this._parseAllEntries({ sessions })

    return this._resolveSessions({ activeSessionIds, entriesById, nowMs, tuiDirectories, waitingSessionIds })
  }

  parseRemoteEnvelope(params: { stdout: string }): {
    active: unknown
    forms: unknown[]
    permissions: unknown[]
    sessions: unknown
    tuiDirectories: string[]
  } {
    const { stdout } = params
    const sections = stdout.split(constant.sessions.ssh.openCodeEnvelopeMarker)

    if (sections.length < 2) {
      return { active: { data: {} }, forms: [], permissions: [], sessions: { data: [] }, tuiDirectories: [] }
    }

    return {
      active: this._recoverSectionJson({ section: sections[1] ?? '' }) ?? { data: {} },
      forms: this._recoverWaitingEntries({ section: sections[2] ?? '' }),
      permissions: this._recoverWaitingEntries({ section: sections[3] ?? '' }),
      sessions: this._recoverSectionJson({ section: sections[0] ?? '' }) ?? { data: [] },
      tuiDirectories: this._resolveTuiDirectories({ section: sections[4] ?? '' }),
    }
  }

  protected _resolveActiveSessionIds(params: { active: unknown }): Set<string> {
    const { active } = params
    const parsedActive = openCodeActiveEnvelopeSchema.parse(active)

    return new Set(Object.keys(parsedActive.data))
  }

  protected _resolveTuiDirectories(params: { section: string }): string[] {
    const { section } = params

    return section
      .split('\n')
      .map((line) => {
        return line.trim()
      })
      .filter((line) => {
        return line.startsWith('/')
      })
  }

  protected _resolveWaitingSessionIds(params: { forms?: unknown[]; permissions?: unknown[] }): Set<string> {
    const { forms, permissions } = params
    const waitingEntries = [...(forms ?? []), ...(permissions ?? [])]

    return new Set(
      waitingEntries
        .map((entry) => {
          return openCodeWaitingEntrySchema.parse(entry).sessionID
        })
        .filter((sessionId) => {
          return sessionId !== ''
        }),
    )
  }

  protected _parseAllEntries(params: { sessions: unknown }): Map<string, OpenCodeSessionEntry> {
    const { sessions } = params
    const parsedEnvelope = openCodeSessionsEnvelopeSchema.parse(sessions)

    return new Map<string, OpenCodeSessionEntry>(
      parsedEnvelope.data.flatMap((rawEntry): [string, OpenCodeSessionEntry][] => {
        const parsedEntry = openCodeSessionEntrySchema.safeParse(rawEntry)

        if (!parsedEntry.success) {
          return []
        }

        return [[parsedEntry.data.id, parsedEntry.data]]
      }),
    )
  }

  protected _resolveSessions(params: {
    activeSessionIds: Set<string>
    entriesById: Map<string, OpenCodeSessionEntry>
    nowMs: number
    tuiDirectories: string[]
    waitingSessionIds: Set<string>
  }): SessionInfo[] {
    const { activeSessionIds, entriesById, nowMs, tuiDirectories, waitingSessionIds } = params
    const { orphanEntries, subagentsByRootId } = this._resolveSubagentGroups({
      activeSessionIds,
      entriesById,
      waitingSessionIds,
    })
    const rootSessions = this._resolveRootSessions({
      activeSessionIds,
      entriesById,
      nowMs,
      subagentsByRootId,
      tuiDirectories,
      waitingSessionIds,
    })
    const orphanSessions = this._resolveOrphanSessions({ activeSessionIds, orphanEntries, waitingSessionIds })

    return [...rootSessions, ...orphanSessions]
  }

  protected _resolveSubagentGroups(params: {
    activeSessionIds: Set<string>
    entriesById: Map<string, OpenCodeSessionEntry>
    waitingSessionIds: Set<string>
  }): OpenCodeSubagentGroups {
    const { activeSessionIds, entriesById, waitingSessionIds } = params

    return [...entriesById.values()]
      .filter((entry) => {
        return entry.parentID !== undefined
      })
      .reduce<OpenCodeSubagentGroups>(
        (groups, entry) => {
          return this._appendActiveChildGroup({ activeSessionIds, entriesById, entry, groups, waitingSessionIds })
        },
        { orphanEntries: [], subagentsByRootId: new Map() },
      )
  }

  protected _appendActiveChildGroup(params: {
    activeSessionIds: Set<string>
    entriesById: Map<string, OpenCodeSessionEntry>
    entry: OpenCodeSessionEntry
    groups: OpenCodeSubagentGroups
    waitingSessionIds: Set<string>
  }): OpenCodeSubagentGroups {
    const { activeSessionIds, entriesById, entry, groups, waitingSessionIds } = params
    const ownStatus = this._resolveSessionStatus({ activeSessionIds, sessionId: entry.id, waitingSessionIds })

    if (ownStatus === SessionStatusMapper.IDLE || entry.time.archived !== undefined) {
      return groups
    }

    const ancestor = this._resolveRootAncestor({ depth: 0, entriesById, entry, visited: new Set<string>() })

    switch (ancestor.kind) {
      case 'archived': {
        return groups
      }

      case 'root': {
        return {
          orphanEntries: groups.orphanEntries,
          subagentsByRootId: this._appendRootSubagent({
            entry,
            groups,
            rootId: ancestor.rootId,
            status: ownStatus,
          }),
        }
      }

      case 'unresolved': {
        return {
          orphanEntries: [...groups.orphanEntries, entry],
          subagentsByRootId: groups.subagentsByRootId,
        }
      }

      default: {
        throw typeUtil.exhaustiveError('unsupported root ancestor kind [kind]', ancestor)
      }
    }
  }

  protected _appendRootSubagent(params: {
    entry: OpenCodeSessionEntry
    groups: OpenCodeSubagentGroups
    rootId: string
    status: SessionStatusMapper
  }): Map<string, SessionSubagentInfo[]> {
    const { entry, groups, rootId, status } = params
    const subagent = this._buildSubagentInfo({ entry, status })
    const rootSubagents = [...(groups.subagentsByRootId.get(rootId) ?? []), subagent]

    return new Map([...groups.subagentsByRootId, [rootId, rootSubagents]])
  }

  protected _resolveRootAncestor(params: {
    depth: number
    entriesById: Map<string, OpenCodeSessionEntry>
    entry: OpenCodeSessionEntry
    visited: Set<string>
  }): OpenCodeRootAncestor {
    const { depth, entriesById, entry, visited } = params

    if (entry.time.archived !== undefined) {
      return { kind: 'archived' }
    }

    if (entry.parentID === undefined) {
      return { kind: 'root', rootId: entry.id }
    }

    if (depth >= constant.sessions.opencodeQuery.maxParentDepth) {
      return { kind: 'unresolved' }
    }

    const parentEntry = entriesById.get(entry.parentID)

    if (parentEntry === undefined || visited.has(entry.parentID)) {
      return { kind: 'unresolved' }
    }

    return this._resolveRootAncestor({
      depth: depth + 1,
      entriesById,
      entry: parentEntry,
      visited: new Set([...visited, entry.parentID]),
    })
  }

  protected _resolveRootSessions(params: {
    activeSessionIds: Set<string>
    entriesById: Map<string, OpenCodeSessionEntry>
    nowMs: number
    subagentsByRootId: Map<string, SessionSubagentInfo[]>
    tuiDirectories: string[]
    waitingSessionIds: Set<string>
  }): SessionInfo[] {
    const { activeSessionIds, entriesById, nowMs, subagentsByRootId, tuiDirectories, waitingSessionIds } = params

    return [...entriesById.values()]
      .filter((entry) => {
        return entry.parentID === undefined
      })
      .filter((entry) => {
        return this._isVisibleRootEntry({
          activeSessionIds,
          entry,
          nowMs,
          subagents: subagentsByRootId.get(entry.id) ?? [],
          tuiDirectories,
          waitingSessionIds,
        })
      })
      .map((entry) => {
        return this._buildSessionInfo({
          activeSessionIds,
          entry,
          kind: '',
          subagents: this._sortSubagents({ subagents: subagentsByRootId.get(entry.id) ?? [] }),
          waitingSessionIds,
        })
      })
  }

  protected _resolveOrphanSessions(params: {
    activeSessionIds: Set<string>
    orphanEntries: OpenCodeSessionEntry[]
    waitingSessionIds: Set<string>
  }): SessionInfo[] {
    const { activeSessionIds, orphanEntries, waitingSessionIds } = params

    return orphanEntries.map((entry) => {
      return this._buildSessionInfo({
        activeSessionIds,
        entry,
        kind: SessionKindMapper.SUBAGENT,
        subagents: [],
        waitingSessionIds,
      })
    })
  }

  protected _isVisibleRootEntry(params: {
    activeSessionIds: Set<string>
    entry: OpenCodeSessionEntry
    nowMs: number
    subagents: SessionSubagentInfo[]
    tuiDirectories: string[]
    waitingSessionIds: Set<string>
  }): boolean {
    const { activeSessionIds, entry, nowMs, subagents, tuiDirectories, waitingSessionIds } = params

    if (entry.time.archived !== undefined) {
      return false
    }

    if (activeSessionIds.has(entry.id) || waitingSessionIds.has(entry.id) || subagents.length > 0) {
      return true
    }

    return this._isRecentlyUsedInTuiDirectory({ entry, nowMs, tuiDirectories })
  }

  protected _isRecentlyUsedInTuiDirectory(params: {
    entry: OpenCodeSessionEntry
    nowMs: number
    tuiDirectories: string[]
  }): boolean {
    const { entry, nowMs, tuiDirectories } = params
    const updated = entry.time.updated

    if (updated === undefined) {
      return false
    }

    if (nowMs - updated > constant.sessions.opencodeQuery.recentSessionWindowMs) {
      return false
    }

    if (tuiDirectories.length === 0) {
      return true
    }

    return tuiDirectories.some((tuiDirectory) => {
      return this._isDirectoryInside({ directory: entry.location.directory, tuiDirectory })
    })
  }

  protected _isDirectoryInside(params: { directory: string; tuiDirectory: string }): boolean {
    const { directory, tuiDirectory } = params

    return directory === tuiDirectory || directory.startsWith(`${tuiDirectory}/`)
  }

  protected _buildSessionInfo(params: {
    activeSessionIds: Set<string>
    entry: OpenCodeSessionEntry
    kind: string
    subagents: SessionSubagentInfo[]
    waitingSessionIds: Set<string>
  }): SessionInfo {
    const { activeSessionIds, entry, kind, subagents, waitingSessionIds } = params
    const ownStatus = this._resolveSessionStatus({ activeSessionIds, sessionId: entry.id, waitingSessionIds })
    const session: SessionInfo = {
      cwd: entry.location.directory,
      kind,
      name: entry.title,
      provider: SessionProviderMapper.OPENCODE,
      sessionId: entry.id,
      startedAt: entry.time.created,
      status: this._resolveEffectiveStatus({ ownStatus, subagents }),
    }
    const sessionWithSubagents = this._attachSubagents({ ownStatus, session, subagents })
    const transcript = this._resolveTranscript({ entry })

    if (transcript === undefined) {
      return sessionWithSubagents
    }

    return { ...sessionWithSubagents, transcript }
  }

  protected _attachSubagents(params: {
    ownStatus: SessionStatusMapper
    session: SessionInfo
    subagents: SessionSubagentInfo[]
  }): SessionInfo {
    const { ownStatus, session, subagents } = params

    if (subagents.length === 0) {
      return session
    }

    return { ...session, ownStatus, subagents }
  }

  protected _buildSubagentInfo(params: {
    entry: OpenCodeSessionEntry
    status: SessionStatusMapper
  }): SessionSubagentInfo {
    const { entry, status } = params
    const subagent: SessionSubagentInfo = {
      agent: entry.agent,
      model: entry.model.id,
      name: entry.title,
      sessionId: entry.id,
      startedAt: entry.time.created,
      status,
    }

    if (entry.time.updated === undefined) {
      return subagent
    }

    return { ...subagent, updatedAt: entry.time.updated }
  }

  protected _sortSubagents(params: { subagents: SessionSubagentInfo[] }): SessionSubagentInfo[] {
    const { subagents } = params
    const statusRankByStatus: Record<SessionStatusMapper, number> = {
      [SessionStatusMapper.BUSY]: 1,
      [SessionStatusMapper.IDLE]: 2,
      [SessionStatusMapper.UNKNOWN]: 3,
      [SessionStatusMapper.WAITING]: 0,
    }

    return [...subagents].sort((left, right) => {
      const statusRankDiff = statusRankByStatus[left.status] - statusRankByStatus[right.status]

      if (statusRankDiff !== 0) {
        return statusRankDiff
      }

      const startedAtDiff = left.startedAt - right.startedAt

      if (startedAtDiff !== 0) {
        return startedAtDiff
      }

      return left.sessionId.localeCompare(right.sessionId)
    })
  }

  protected _resolveEffectiveStatus(params: {
    ownStatus: SessionStatusMapper
    subagents: SessionSubagentInfo[]
  }): SessionStatusMapper {
    const { ownStatus, subagents } = params
    const statuses = [
      ownStatus,
      ...subagents.map((subagent) => {
        return subagent.status
      }),
    ]

    if (statuses.includes(SessionStatusMapper.WAITING)) {
      return SessionStatusMapper.WAITING
    }

    if (statuses.includes(SessionStatusMapper.BUSY)) {
      return SessionStatusMapper.BUSY
    }

    return ownStatus
  }

  protected _resolveSessionStatus(params: {
    activeSessionIds: Set<string>
    sessionId: string
    waitingSessionIds: Set<string>
  }): SessionStatusMapper {
    const { activeSessionIds, sessionId, waitingSessionIds } = params

    if (waitingSessionIds.has(sessionId)) {
      return SessionStatusMapper.WAITING
    }

    if (activeSessionIds.has(sessionId)) {
      return SessionStatusMapper.BUSY
    }

    return SessionStatusMapper.IDLE
  }

  protected _resolveTranscript(params: { entry: OpenCodeSessionEntry }): SessionTranscriptStats | undefined {
    const { entry } = params

    if (!this._hasTranscriptSignal({ entry })) {
      return undefined
    }

    return {
      aiTitle: '',
      cacheCreationTokens: entry.tokens.cache.write,
      cacheReadTokens: entry.tokens.cache.read,
      gitBranch: '',
      inputTokens: entry.tokens.input,
      lastActivityAt: entry.time.updated,
      lastPrompt: '',
      model: entry.model.id,
      outputTokens: entry.tokens.output,
      thinkingTokens: entry.tokens.reasoning,
      userTurnsCount: 0,
      version: '',
    }
  }

  protected _hasTranscriptSignal(params: { entry: OpenCodeSessionEntry }): boolean {
    const { entry } = params

    return (
      entry.model.id !== '' ||
      entry.tokens.cache.read > 0 ||
      entry.tokens.cache.write > 0 ||
      entry.tokens.input > 0 ||
      entry.tokens.output > 0 ||
      entry.tokens.reasoning > 0
    )
  }

  protected _recoverSectionJson(params: { section: string }): unknown {
    const { section } = params
    const startIndex = section.indexOf('{')
    const endIndex = section.lastIndexOf('}')

    if (startIndex < 0 || endIndex <= startIndex) {
      return undefined
    }

    try {
      return JSON.parse(section.slice(startIndex, endIndex + 1))
    } catch {
      return undefined
    }
  }

  protected _recoverWaitingEntries(params: { section: string }): unknown[] {
    const { section } = params
    const recovered = this._recoverSectionArrayJson({ section })

    if (!Array.isArray(recovered)) {
      return []
    }

    return recovered.flatMap((envelope) => {
      const parsedEnvelope = openCodeSessionsEnvelopeSchema.safeParse(envelope)

      if (!parsedEnvelope.success) {
        return []
      }

      return parsedEnvelope.data.data
    })
  }

  protected _recoverSectionArrayJson(params: { section: string }): unknown {
    const { section } = params
    const startIndex = section.indexOf('[')
    const endIndex = section.lastIndexOf(']')

    if (startIndex < 0 || endIndex <= startIndex) {
      return undefined
    }

    try {
      return JSON.parse(section.slice(startIndex, endIndex + 1))
    } catch {
      return undefined
    }
  }
}
