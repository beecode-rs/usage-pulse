import { typeUtil } from '@beecode/msh-util'
import { z } from 'zod'

import { ClaudeSubagentLifecycle } from '#src/main/business/enum/claude-subagent-lifecycle-enum'
import { constant } from '#src/main/util/constant'
import { objectUtil } from '#src/main/util/object-util'
import { SessionStatusMapper } from '#src/shared/business/enum/session-status-mapper-enum'
import { type SessionInfo, type SessionSubagentInfo } from '#src/shared/business/model/session-model'

export type ClaudeSubagentMetaRaw = {
  agentId: string
  fallbackModel?: string
  firstTimestampMs?: number
  lastTimestampMs?: number
  metaJson: string
}

export type ClaudeSessionSubagentsRaw = {
  metaEntries: ClaudeSubagentMetaRaw[]
  parentEventLines: string[]
  sessionId: string
}

export type ClaudeRemoteEnvelope = {
  agentsStdout: string
  openCodePids: Set<number>
  rawBySessionId: Map<string, ClaudeSessionSubagentsRaw>
}

const claudeSubagentMetaSchema = z.object({
  agentType: z.string().catch(''),
  description: z.string().catch(''),
  finished: z.boolean().catch(false),
  model: z.string().catch(''),
  pickedEffortModel: z.string().catch(''),
  toolUseId: z.string().catch(''),
})

type ParsedMetaEntry = {
  agentId: string
  agentType: string
  description: string
  fallbackModel: string
  firstTimestampMs: number | undefined
  isFinished: boolean
  lastTimestampMs: number | undefined
  model: string
  pickedEffortModel: string
  toolUseId: string
}

type PendingMetaHeader = {
  agentId: string
  fallbackModel: string
  firstTimestampMs: number | undefined
  lastTimestampMs: number | undefined
}

type EnvelopeParseState = {
  currentSessionId: string | undefined
  isInEventsSection: boolean
  pendingMetaHeader: PendingMetaHeader | undefined
  rawBySessionId: Map<string, ClaudeSessionSubagentsRaw>
}

type SendMessageResumeRecord = {
  previousLastNotificationAtMs: number | undefined
  previousLifecycle: ClaudeSubagentLifecycle
  targetKey: string
}

type TrackedSubagent = {
  agent: string
  key: string
  lastActivityAt: number | undefined
  lastNotificationAtMs: number | undefined
  lifecycle: ClaudeSubagentLifecycle
  name: string
  requestedModel: string
  resolvedModel: string
  startedAt: number | undefined
  toolUseId: string
}

type ParentTrackingState = {
  byKey: Map<string, TrackedSubagent>
  keyByToolUseId: Map<string, string>
  sendMessageByToolUseId: Map<string, SendMessageResumeRecord>
}

type MergedSubagentCandidate = {
  activityAt: number | undefined
  agent: string
  lifecycle: ClaudeSubagentLifecycle
  model: string
  name: string
  sessionId: string
  startedAt: number
  updatedAt: number | undefined
}

type ParsedTaskNotification = {
  note: string
  status: string
  summary: string
  taskId: string
  toolUseId: string
}

export class SessionsClaudeSubagentParserService {
  parseRemoteEnvelope(params: { stdout: string }): ClaudeRemoteEnvelope {
    const { stdout } = params
    const marker = constant.sessions.ssh.claudeSubagentsEnvelopeMarker
    const markerIndex = stdout.indexOf(marker)

    if (markerIndex < 0) {
      return { agentsStdout: stdout, openCodePids: new Set(), rawBySessionId: new Map() }
    }

    const agentsStdout = stdout.slice(0, markerIndex)
    const subagentsSection = stdout.slice(markerIndex + marker.length)
    const finalState = subagentsSection.split('\n').reduce<EnvelopeParseState>(
      (state, rawLine) => {
        return this._reduceEnvelopeLine({ rawLine, state })
      },
      {
        currentSessionId: undefined,
        isInEventsSection: false,
        pendingMetaHeader: undefined,
        rawBySessionId: new Map(),
      },
    )

    return {
      agentsStdout,
      openCodePids: this._parseOpenCodePids({ subagentsSection }),
      rawBySessionId: finalState.rawBySessionId,
    }
  }

  enrichSessions(params: {
    rawBySessionId: Map<string, ClaudeSessionSubagentsRaw>
    sessions: SessionInfo[]
  }): SessionInfo[] {
    const { rawBySessionId, sessions } = params

    return sessions.map((session) => {
      return this.enrichSession({ raw: rawBySessionId.get(session.sessionId), session })
    })
  }

  enrichSession(params: { raw: ClaudeSessionSubagentsRaw | undefined; session: SessionInfo }): SessionInfo {
    const { raw, session } = params

    if (raw === undefined) {
      return session
    }

    const subagents = this.parseActiveSubagents({
      parentStartedAt: session.startedAt,
      parentStatus: session.status,
      raw,
    })

    if (subagents.length === 0) {
      return session
    }

    return {
      ...session,
      ownStatus: session.status,
      status: this._resolveEffectiveStatus({ ownStatus: session.status, subagents }),
      subagents,
    }
  }

  parseActiveSubagents(params: {
    parentStartedAt: number
    parentStatus: SessionStatusMapper
    raw: ClaudeSessionSubagentsRaw
  }): SessionSubagentInfo[] {
    const { parentStartedAt, parentStatus, raw } = params
    const metaByAgentId = this._parseMetaEntries({ metaEntries: raw.metaEntries })
    const agentIdByToolUseId = this._buildAgentIdByToolUseId({ metaByAgentId })
    const trackingState = this._foldParentEvents({
      agentIdByToolUseId,
      metaByAgentId,
      parentEventLines: raw.parentEventLines,
    })
    const mergedCandidates = this._mergeTrackedAndMetaCandidates({
      metaByAgentId,
      parentStartedAt,
      trackingState,
    })
    const activeSubagents = mergedCandidates
      .filter((candidate) => {
        return this._isActiveCandidate({ candidate, parentStartedAt, parentStatus })
      })
      .map((candidate) => {
        return this._buildSubagentInfo({ candidate })
      })

    return this._sortSubagents({ subagents: activeSubagents })
  }

  protected _parseOpenCodePids(params: { subagentsSection: string }): Set<number> {
    const { subagentsSection } = params
    const pidPrefix = `${constant.sessions.ssh.claudeOpenCodePidMarker}\t`
    const pids = subagentsSection
      .split('\n')
      .filter((line) => {
        return line.startsWith(pidPrefix)
      })
      .map((line) => {
        return line.slice(pidPrefix.length).trim()
      })
      .filter((pidText) => {
        return constant.digitsOnlyRegex.test(pidText)
      })
      .map(Number)

    return new Set(pids)
  }

  protected _reduceEnvelopeLine(params: { rawLine: string; state: EnvelopeParseState }): EnvelopeParseState {
    const { rawLine, state } = params
    const line = rawLine.replace(/\r$/, '')

    if (line.trim() === '') {
      return state
    }

    const sessionPrefix = `${constant.sessions.ssh.claudeSubagentsSessionMarker}\t`

    if (line.startsWith(sessionPrefix)) {
      return this._beginEnvelopeSession({ sessionId: line.slice(sessionPrefix.length).trim(), state })
    }

    if (state.currentSessionId === undefined) {
      return state
    }

    if (line === constant.sessions.ssh.claudeSubagentsEventsMarker) {
      return { ...state, isInEventsSection: true, pendingMetaHeader: undefined }
    }

    const metaPrefix = `${constant.sessions.ssh.claudeSubagentsMetaMarker}\t`

    if (line.startsWith(metaPrefix)) {
      return this._beginEnvelopeMeta({ headerText: line.slice(metaPrefix.length), state })
    }

    if (state.pendingMetaHeader !== undefined) {
      return this._appendEnvelopeMetaBody({ metaJson: line, state })
    }

    if (state.isInEventsSection) {
      return this._appendEnvelopeEventLine({ eventLine: line, state })
    }

    return state
  }

  protected _beginEnvelopeSession(params: { sessionId: string; state: EnvelopeParseState }): EnvelopeParseState {
    const { sessionId, state } = params

    if (sessionId === '') {
      return { ...state, currentSessionId: undefined, isInEventsSection: false, pendingMetaHeader: undefined }
    }

    const existing = state.rawBySessionId.get(sessionId) ?? {
      metaEntries: [],
      parentEventLines: [],
      sessionId,
    }

    return {
      currentSessionId: sessionId,
      isInEventsSection: false,
      pendingMetaHeader: undefined,
      rawBySessionId: new Map([...state.rawBySessionId, [sessionId, existing]]),
    }
  }

  protected _beginEnvelopeMeta(params: { headerText: string; state: EnvelopeParseState }): EnvelopeParseState {
    const { headerText, state } = params
    const parts = headerText.split('\t')
    const agentId = (parts[0] ?? '').trim()

    if (agentId === '') {
      return { ...state, isInEventsSection: false, pendingMetaHeader: undefined }
    }

    return {
      ...state,
      isInEventsSection: false,
      pendingMetaHeader: {
        agentId,
        fallbackModel: (parts[3] ?? '').trim(),
        firstTimestampMs: this._parseTimestampMs(parts[1]),
        lastTimestampMs: this._parseTimestampMs(parts[2]),
      },
    }
  }

  protected _appendEnvelopeMetaBody(params: { metaJson: string; state: EnvelopeParseState }): EnvelopeParseState {
    const { metaJson, state } = params
    const sessionId = state.currentSessionId
    const pendingMetaHeader = state.pendingMetaHeader

    if (sessionId === undefined || pendingMetaHeader === undefined) {
      return { ...state, pendingMetaHeader: undefined }
    }

    const existing = state.rawBySessionId.get(sessionId)

    if (existing === undefined) {
      return { ...state, pendingMetaHeader: undefined }
    }

    const nextMetaEntry: ClaudeSubagentMetaRaw = {
      agentId: pendingMetaHeader.agentId,
      fallbackModel: pendingMetaHeader.fallbackModel,
      firstTimestampMs: pendingMetaHeader.firstTimestampMs,
      lastTimestampMs: pendingMetaHeader.lastTimestampMs,
      metaJson,
    }
    const nextSessionRaw: ClaudeSessionSubagentsRaw = {
      ...existing,
      metaEntries: [...existing.metaEntries, nextMetaEntry],
    }

    return {
      ...state,
      pendingMetaHeader: undefined,
      rawBySessionId: new Map([...state.rawBySessionId, [sessionId, nextSessionRaw]]),
    }
  }

  protected _appendEnvelopeEventLine(params: { eventLine: string; state: EnvelopeParseState }): EnvelopeParseState {
    const { eventLine, state } = params
    const sessionId = state.currentSessionId

    if (sessionId === undefined) {
      return state
    }

    const existing = state.rawBySessionId.get(sessionId)

    if (existing === undefined) {
      return state
    }

    const nextSessionRaw: ClaudeSessionSubagentsRaw = {
      ...existing,
      parentEventLines: [...existing.parentEventLines, eventLine],
    }

    return {
      ...state,
      rawBySessionId: new Map([...state.rawBySessionId, [sessionId, nextSessionRaw]]),
    }
  }

  protected _parseMetaEntries(params: { metaEntries: ClaudeSubagentMetaRaw[] }): Map<string, ParsedMetaEntry> {
    const { metaEntries } = params

    return new Map<string, ParsedMetaEntry>(
      metaEntries.flatMap((entry): [string, ParsedMetaEntry][] => {
        if (entry.agentId.trim() === '') {
          return []
        }

        const parsedObject = this._tryParseJsonRecord(entry.metaJson)

        if (parsedObject === undefined) {
          return []
        }

        const parsedMeta = claudeSubagentMetaSchema.safeParse(parsedObject)

        if (!parsedMeta.success) {
          return []
        }

        return [
          [
            entry.agentId,
            {
              agentId: entry.agentId,
              agentType: parsedMeta.data.agentType,
              description: parsedMeta.data.description,
              fallbackModel: entry.fallbackModel ?? '',
              firstTimestampMs: entry.firstTimestampMs,
              isFinished: parsedMeta.data.finished,
              lastTimestampMs: entry.lastTimestampMs,
              model: parsedMeta.data.model,
              pickedEffortModel: parsedMeta.data.pickedEffortModel,
              toolUseId: parsedMeta.data.toolUseId,
            },
          ],
        ]
      }),
    )
  }

  protected _buildAgentIdByToolUseId(params: { metaByAgentId: Map<string, ParsedMetaEntry> }): Map<string, string> {
    const { metaByAgentId } = params

    return new Map<string, string>(
      [...metaByAgentId.values()]
        .filter((meta) => {
          return meta.toolUseId !== ''
        })
        .map((meta): [string, string] => {
          return [meta.toolUseId, meta.agentId]
        }),
    )
  }

  protected _foldParentEvents(params: {
    agentIdByToolUseId: Map<string, string>
    metaByAgentId: Map<string, ParsedMetaEntry>
    parentEventLines: string[]
  }): ParentTrackingState {
    const { agentIdByToolUseId, metaByAgentId, parentEventLines } = params

    return parentEventLines.reduce<ParentTrackingState>(
      (state, line) => {
        return this._applyParentEventLine({ agentIdByToolUseId, line, metaByAgentId, state })
      },
      {
        byKey: new Map(),
        keyByToolUseId: new Map(),
        sendMessageByToolUseId: new Map(),
      },
    )
  }

  protected _applyParentEventLine(params: {
    agentIdByToolUseId: Map<string, string>
    line: string
    metaByAgentId: Map<string, ParsedMetaEntry>
    state: ParentTrackingState
  }): ParentTrackingState {
    const { agentIdByToolUseId, line, metaByAgentId, state } = params
    const record = this._tryParseJsonRecord(line)

    if (record === undefined) {
      return state
    }

    const recordType = this._resolveNonEmptyString(record['type'])

    switch (recordType) {
      case 'assistant': {
        return this._applyAssistantRecord({ agentIdByToolUseId, metaByAgentId, record, state })
      }

      case 'queue-operation': {
        return this._applyQueueOperationRecord({ metaByAgentId, record, state })
      }

      case 'user': {
        return this._applyUserRecord({ agentIdByToolUseId, metaByAgentId, record, state })
      }

      default: {
        return state
      }
    }
  }

  protected _applyAssistantRecord(params: {
    agentIdByToolUseId: Map<string, string>
    metaByAgentId: Map<string, ParsedMetaEntry>
    record: Record<string, unknown>
    state: ParentTrackingState
  }): ParentTrackingState {
    const { agentIdByToolUseId, metaByAgentId, record, state } = params
    const message = objectUtil.asRecord(record['message'])
    const content = message?.['content']

    if (!Array.isArray(content)) {
      return state
    }

    const timestampMs = this._parseTimestampMs(record['timestamp'])

    return content.reduce<ParentTrackingState>((currentState, rawBlock) => {
      const block = objectUtil.asRecord(rawBlock)

      if (block?.['type'] !== 'tool_use') {
        return currentState
      }

      return this._applyToolUseBlock({
        agentIdByToolUseId,
        block,
        metaByAgentId,
        state: currentState,
        timestampMs,
      })
    }, state)
  }

  protected _applyToolUseBlock(params: {
    agentIdByToolUseId: Map<string, string>
    block: Record<string, unknown>
    metaByAgentId: Map<string, ParsedMetaEntry>
    state: ParentTrackingState
    timestampMs: number | undefined
  }): ParentTrackingState {
    const { agentIdByToolUseId, block, metaByAgentId, state, timestampMs } = params
    const toolName = this._resolveNonEmptyString(block['name'])

    switch (toolName) {
      case 'Agent':
      case 'Task': {
        return this._applyAgentToolUse({ agentIdByToolUseId, block, state, timestampMs })
      }

      case 'SendMessage': {
        return this._applySendMessageToolUse({ block, metaByAgentId, state, timestampMs })
      }

      default: {
        return state
      }
    }
  }

  protected _applyAgentToolUse(params: {
    agentIdByToolUseId: Map<string, string>
    block: Record<string, unknown>
    state: ParentTrackingState
    timestampMs: number | undefined
  }): ParentTrackingState {
    const { agentIdByToolUseId, block, state, timestampMs } = params
    const toolUseId = this._resolveNonEmptyString(block['id'])

    if (toolUseId === '') {
      return state
    }

    const input = objectUtil.asRecord(block['input'])
    const resumeAgentId = this._resolveNonEmptyString(input?.['resume'])
    const key = this._resolveAgentToolUseKey({ agentIdByToolUseId, resumeAgentId, toolUseId })
    const existing = state.byKey.get(key)
    const nextTracked: TrackedSubagent = {
      agent: this._resolvePreferredString({
        fallback: existing?.agent ?? '',
        primary: this._resolveNonEmptyString(input?.['subagent_type']),
      }),
      key,
      lastActivityAt: this._resolveMaxTimestamp(existing?.lastActivityAt, timestampMs),
      lastNotificationAtMs: this._resolveMaxTimestamp(existing?.lastNotificationAtMs, timestampMs),
      lifecycle: ClaudeSubagentLifecycle.RUNNING,
      name: this._resolvePreferredString({
        fallback: existing?.name ?? '',
        primary: this._resolveNonEmptyString(input?.['description']),
      }),
      requestedModel: this._resolvePreferredString({
        fallback: existing?.requestedModel ?? '',
        primary: this._resolveNonEmptyString(input?.['model']),
      }),
      resolvedModel: existing?.resolvedModel ?? '',
      startedAt: existing?.startedAt ?? timestampMs,
      toolUseId,
    }

    return {
      ...state,
      byKey: new Map([...state.byKey, [key, nextTracked]]),
      keyByToolUseId: new Map([...state.keyByToolUseId, [toolUseId, key]]),
    }
  }

  protected _resolveAgentToolUseKey(params: {
    agentIdByToolUseId: Map<string, string>
    resumeAgentId: string
    toolUseId: string
  }): string {
    const { agentIdByToolUseId, resumeAgentId, toolUseId } = params

    if (resumeAgentId !== '') {
      return resumeAgentId
    }

    return agentIdByToolUseId.get(toolUseId) ?? toolUseId
  }

  protected _applySendMessageToolUse(params: {
    block: Record<string, unknown>
    metaByAgentId: Map<string, ParsedMetaEntry>
    state: ParentTrackingState
    timestampMs: number | undefined
  }): ParentTrackingState {
    const { block, metaByAgentId, state, timestampMs } = params
    const toolUseId = this._resolveNonEmptyString(block['id'])
    const input = objectUtil.asRecord(block['input'])
    const targetKey = this._resolveNonEmptyString(input?.['to'])

    if (toolUseId === '' || targetKey === '') {
      return state
    }

    const existing = state.byKey.get(targetKey)
    const metaEntry = metaByAgentId.get(targetKey)

    if (existing === undefined && metaEntry === undefined) {
      return state
    }

    const previousLifecycle = this._resolvePreviousLifecycle({ existing, metaEntry })
    const previousLastNotificationAtMs = existing?.lastNotificationAtMs
    const nextTracked: TrackedSubagent = {
      agent: existing?.agent ?? metaEntry?.agentType ?? '',
      key: targetKey,
      lastActivityAt: this._resolveMaxTimestamp(existing?.lastActivityAt, timestampMs),
      lastNotificationAtMs: this._resolveMaxTimestamp(previousLastNotificationAtMs, timestampMs),
      lifecycle: ClaudeSubagentLifecycle.RUNNING,
      name: existing?.name ?? metaEntry?.description ?? '',
      requestedModel: existing?.requestedModel ?? '',
      resolvedModel: existing?.resolvedModel ?? '',
      startedAt: existing?.startedAt ?? metaEntry?.firstTimestampMs ?? timestampMs,
      toolUseId: existing?.toolUseId ?? metaEntry?.toolUseId ?? '',
    }

    return {
      ...state,
      byKey: new Map([...state.byKey, [targetKey, nextTracked]]),
      sendMessageByToolUseId: new Map([
        ...state.sendMessageByToolUseId,
        [toolUseId, { previousLastNotificationAtMs, previousLifecycle, targetKey }],
      ]),
    }
  }

  protected _resolvePreviousLifecycle(params: {
    existing: TrackedSubagent | undefined
    metaEntry: ParsedMetaEntry | undefined
  }): ClaudeSubagentLifecycle {
    const { existing, metaEntry } = params

    if (existing !== undefined) {
      return existing.lifecycle
    }

    if (metaEntry?.isFinished) {
      return ClaudeSubagentLifecycle.FINISHED
    }

    return ClaudeSubagentLifecycle.RUNNING
  }

  protected _applyQueueOperationRecord(params: {
    metaByAgentId: Map<string, ParsedMetaEntry>
    record: Record<string, unknown>
    state: ParentTrackingState
  }): ParentTrackingState {
    const { metaByAgentId, record, state } = params

    if (record['operation'] !== 'enqueue') {
      return state
    }

    const content = this._resolveNonEmptyString(record['content'])

    if (!content.includes('<task-notification>')) {
      return state
    }

    return this._applyTaskNotificationContent({
      content,
      effectiveTimestampMs: this._parseTimestampMs(record['timestamp']),
      metaByAgentId,
      state,
    })
  }

  protected _applyUserRecord(params: {
    agentIdByToolUseId: Map<string, string>
    metaByAgentId: Map<string, ParsedMetaEntry>
    record: Record<string, unknown>
    state: ParentTrackingState
  }): ParentTrackingState {
    const { agentIdByToolUseId, metaByAgentId, record, state } = params
    const message = objectUtil.asRecord(record['message'])
    const content = message?.['content']
    const timestampMs = this._parseTimestampMs(record['timestamp'])
    const sentAtMs = this._resolveFiniteTimestamp(record['sentAtMs'])
    const effectiveNotificationMs = sentAtMs ?? timestampMs

    if (typeof content === 'string') {
      if (!content.includes('<task-notification>')) {
        return state
      }

      return this._applyTaskNotificationContent({
        content,
        effectiveTimestampMs: effectiveNotificationMs,
        metaByAgentId,
        state,
      })
    }

    if (!Array.isArray(content)) {
      return state
    }

    const toolUseResult = objectUtil.asRecord(record['toolUseResult'])

    return content.reduce<ParentTrackingState>((currentState, rawBlock) => {
      const block = objectUtil.asRecord(rawBlock)

      if (block === undefined) {
        return currentState
      }

      return this._applyUserContentBlock({
        agentIdByToolUseId,
        block,
        effectiveNotificationMs,
        metaByAgentId,
        state: currentState,
        timestampMs,
        toolUseResult,
      })
    }, state)
  }

  protected _applyUserContentBlock(params: {
    agentIdByToolUseId: Map<string, string>
    block: Record<string, unknown>
    effectiveNotificationMs: number | undefined
    metaByAgentId: Map<string, ParsedMetaEntry>
    state: ParentTrackingState
    timestampMs: number | undefined
    toolUseResult: Record<string, unknown> | undefined
  }): ParentTrackingState {
    const { agentIdByToolUseId, block, effectiveNotificationMs, metaByAgentId, state, timestampMs, toolUseResult } =
      params
    const blockType = this._resolveNonEmptyString(block['type'])

    switch (blockType) {
      case 'text': {
        const text = this._resolveNonEmptyString(block['text'])

        if (!text.includes('<task-notification>')) {
          return state
        }

        return this._applyTaskNotificationContent({
          content: text,
          effectiveTimestampMs: effectiveNotificationMs,
          metaByAgentId,
          state,
        })
      }

      case 'tool_result': {
        return this._applyToolResultBlock({
          agentIdByToolUseId,
          block,
          state,
          timestampMs,
          toolUseResult,
        })
      }

      default: {
        return state
      }
    }
  }

  protected _applyToolResultBlock(params: {
    agentIdByToolUseId: Map<string, string>
    block: Record<string, unknown>
    state: ParentTrackingState
    timestampMs: number | undefined
    toolUseResult: Record<string, unknown> | undefined
  }): ParentTrackingState {
    const { agentIdByToolUseId, block, state, timestampMs, toolUseResult } = params
    const toolUseId = this._resolveNonEmptyString(block['tool_use_id'])

    if (toolUseId === '') {
      return state
    }

    const sendMessageRecord = state.sendMessageByToolUseId.get(toolUseId)

    if (sendMessageRecord !== undefined) {
      return this._applySendMessageResult({ block, sendMessageRecord, state })
    }

    const existingKey = state.keyByToolUseId.get(toolUseId) ?? agentIdByToolUseId.get(toolUseId)
    const resultAgentId = this._resolveNonEmptyString(toolUseResult?.['agentId'])
    const isAsyncLaunch = this._isAsyncLaunchResult({ toolUseResult })

    if (existingKey === undefined && resultAgentId === '' && !isAsyncLaunch) {
      return state
    }

    const targetKey = this._resolveToolResultTargetKey({ existingKey, resultAgentId, toolUseId })
    const existing = this._resolveExistingTracked({ existingKey, state, targetKey })
    const nextLifecycle = this._resolveToolResultLifecycle({ isAsyncLaunch })
    const nextTracked: TrackedSubagent = {
      agent: existing?.agent ?? '',
      key: targetKey,
      lastActivityAt: this._resolveMaxTimestamp(existing?.lastActivityAt, timestampMs),
      lastNotificationAtMs: existing?.lastNotificationAtMs,
      lifecycle: nextLifecycle,
      name: this._resolvePreferredString({
        fallback: existing?.name ?? '',
        primary: this._resolveNonEmptyString(toolUseResult?.['description']),
      }),
      requestedModel: existing?.requestedModel ?? '',
      resolvedModel: this._resolvePreferredString({
        fallback: existing?.resolvedModel ?? '',
        primary: this._resolveNonEmptyString(toolUseResult?.['resolvedModel']),
      }),
      startedAt: existing?.startedAt ?? timestampMs,
      toolUseId,
    }

    return this._storeRekeyedTracked({ existingKey, nextTracked, state, targetKey, toolUseId })
  }

  protected _applySendMessageResult(params: {
    block: Record<string, unknown>
    sendMessageRecord: SendMessageResumeRecord
    state: ParentTrackingState
  }): ParentTrackingState {
    const { block, sendMessageRecord, state } = params

    if (block['is_error'] !== true) {
      return state
    }

    const existing = state.byKey.get(sendMessageRecord.targetKey)

    if (existing === undefined) {
      return state
    }

    const reverted: TrackedSubagent = {
      ...existing,
      lastNotificationAtMs: sendMessageRecord.previousLastNotificationAtMs,
      lifecycle: sendMessageRecord.previousLifecycle,
    }

    return {
      ...state,
      byKey: new Map([...state.byKey, [sendMessageRecord.targetKey, reverted]]),
    }
  }

  protected _isAsyncLaunchResult(params: { toolUseResult: Record<string, unknown> | undefined }): boolean {
    const { toolUseResult } = params

    if (toolUseResult === undefined) {
      return false
    }

    return toolUseResult['isAsync'] === true || toolUseResult['status'] === 'async_launched'
  }

  protected _resolveToolResultTargetKey(params: {
    existingKey: string | undefined
    resultAgentId: string
    toolUseId: string
  }): string {
    const { existingKey, resultAgentId, toolUseId } = params

    if (resultAgentId !== '') {
      return resultAgentId
    }

    return existingKey ?? toolUseId
  }

  protected _resolveExistingTracked(params: {
    existingKey: string | undefined
    state: ParentTrackingState
    targetKey: string
  }): TrackedSubagent | undefined {
    const { existingKey, state, targetKey } = params

    if (existingKey !== undefined) {
      return state.byKey.get(existingKey) ?? state.byKey.get(targetKey)
    }

    return state.byKey.get(targetKey)
  }

  protected _resolveToolResultLifecycle(params: { isAsyncLaunch: boolean }): ClaudeSubagentLifecycle {
    const { isAsyncLaunch } = params

    if (isAsyncLaunch) {
      return ClaudeSubagentLifecycle.RUNNING
    }

    return ClaudeSubagentLifecycle.FINISHED
  }

  protected _storeRekeyedTracked(params: {
    existingKey: string | undefined
    nextTracked: TrackedSubagent
    state: ParentTrackingState
    targetKey: string
    toolUseId: string
  }): ParentTrackingState {
    const { existingKey, nextTracked, state, targetKey, toolUseId } = params
    const keptEntries = [...state.byKey.entries()].filter(([key]) => {
      return key !== existingKey && key !== targetKey
    })

    return {
      ...state,
      byKey: new Map([...keptEntries, [targetKey, nextTracked]]),
      keyByToolUseId: new Map([...state.keyByToolUseId, [toolUseId, targetKey]]),
    }
  }

  protected _applyTaskNotificationContent(params: {
    content: string
    effectiveTimestampMs: number | undefined
    metaByAgentId: Map<string, ParsedMetaEntry>
    state: ParentTrackingState
  }): ParentTrackingState {
    const { content, effectiveTimestampMs, metaByAgentId, state } = params
    const notification = this._parseTaskNotification({ content })

    if (notification === undefined) {
      return state
    }

    const targetKey = this._resolveNotificationTargetKey({ metaByAgentId, notification, state })

    if (targetKey === undefined) {
      return state
    }

    const existing = state.byKey.get(targetKey)

    if (
      existing?.lastNotificationAtMs !== undefined &&
      effectiveTimestampMs !== undefined &&
      effectiveTimestampMs < existing.lastNotificationAtMs
    ) {
      return state
    }

    const lifecycle = this._resolveNotificationLifecycle({ notification })
    const metaEntry = metaByAgentId.get(targetKey)
    const nextTracked: TrackedSubagent = {
      agent: existing?.agent ?? metaEntry?.agentType ?? '',
      key: targetKey,
      lastActivityAt: this._resolveMaxTimestamp(existing?.lastActivityAt, effectiveTimestampMs),
      lastNotificationAtMs: this._resolveMaxTimestamp(existing?.lastNotificationAtMs, effectiveTimestampMs),
      lifecycle,
      name: existing?.name ?? metaEntry?.description ?? '',
      requestedModel: existing?.requestedModel ?? '',
      resolvedModel: existing?.resolvedModel ?? '',
      startedAt: existing?.startedAt ?? metaEntry?.firstTimestampMs ?? effectiveTimestampMs,
      toolUseId: this._resolvePreferredString({
        fallback: existing?.toolUseId ?? metaEntry?.toolUseId ?? '',
        primary: notification.toolUseId,
      }),
    }

    return {
      ...state,
      byKey: new Map([...state.byKey, [targetKey, nextTracked]]),
    }
  }

  protected _parseTaskNotification(params: { content: string }): ParsedTaskNotification | undefined {
    const { content } = params
    const taskId = this._extractRegexGroup({
      regex: constant.sessions.claudeSubagents.taskNotificationTaskIdRegex,
      value: content,
    })

    if (taskId === '') {
      return undefined
    }

    return {
      note: this._extractRegexGroup({
        regex: constant.sessions.claudeSubagents.taskNotificationNoteRegex,
        value: content,
      }),
      status: this._extractRegexGroup({
        regex: constant.sessions.claudeSubagents.taskNotificationStatusRegex,
        value: content,
      }),
      summary: this._extractRegexGroup({
        regex: constant.sessions.claudeSubagents.taskNotificationSummaryRegex,
        value: content,
      }),
      taskId,
      toolUseId: this._extractRegexGroup({
        regex: constant.sessions.claudeSubagents.taskNotificationToolUseIdRegex,
        value: content,
      }),
    }
  }

  protected _resolveNotificationTargetKey(params: {
    metaByAgentId: Map<string, ParsedMetaEntry>
    notification: ParsedTaskNotification
    state: ParentTrackingState
  }): string | undefined {
    const { metaByAgentId, notification, state } = params

    if (state.byKey.has(notification.taskId)) {
      return notification.taskId
    }

    if (notification.toolUseId !== '') {
      const mappedKey = state.keyByToolUseId.get(notification.toolUseId)

      if (mappedKey !== undefined) {
        return mappedKey
      }
    }

    if (metaByAgentId.has(notification.taskId)) {
      return notification.taskId
    }

    return undefined
  }

  protected _resolveNotificationLifecycle(params: { notification: ParsedTaskNotification }): ClaudeSubagentLifecycle {
    const { notification } = params
    const summaryLower = notification.summary.toLowerCase()
    const noteLower = notification.note.toLowerCase()

    if (summaryLower.includes('was resumed by the user') || noteLower.includes('resumed this agent')) {
      return ClaudeSubagentLifecycle.RUNNING
    }

    if (
      notification.status === 'completed' &&
      (summaryLower.includes('is waiting on its own background work') ||
        summaryLower.includes('is waiting on agents it started') ||
        noteLower.includes('stopped with background work of its own still running'))
    ) {
      return ClaudeSubagentLifecycle.PARKED_ON_BACKGROUND
    }

    return ClaudeSubagentLifecycle.FINISHED
  }

  protected _mergeTrackedAndMetaCandidates(params: {
    metaByAgentId: Map<string, ParsedMetaEntry>
    parentStartedAt: number
    trackingState: ParentTrackingState
  }): MergedSubagentCandidate[] {
    const { metaByAgentId, parentStartedAt, trackingState } = params
    const trackedCandidates = [...trackingState.byKey.values()].map((tracked) => {
      return this._buildMergedCandidateFromTracked({
        metaEntry: metaByAgentId.get(tracked.key),
        parentStartedAt,
        tracked,
      })
    })
    const metaOnlyCandidates = [...metaByAgentId.values()]
      .filter((metaEntry) => {
        return !trackingState.byKey.has(metaEntry.agentId)
      })
      .map((metaEntry) => {
        return this._buildMergedCandidateFromMetaOnly({ metaEntry, parentStartedAt })
      })

    return [...trackedCandidates, ...metaOnlyCandidates]
  }

  protected _buildMergedCandidateFromTracked(params: {
    metaEntry: ParsedMetaEntry | undefined
    parentStartedAt: number
    tracked: TrackedSubagent
  }): MergedSubagentCandidate {
    const { metaEntry, parentStartedAt, tracked } = params
    const startedAt = tracked.startedAt ?? metaEntry?.firstTimestampMs ?? parentStartedAt
    const updatedAt = this._resolveMaxTimestamp(tracked.lastActivityAt, metaEntry?.lastTimestampMs)

    return {
      activityAt: this._resolveMaxTimestamp(updatedAt, tracked.startedAt ?? metaEntry?.firstTimestampMs),
      agent: this._resolveFirstNonEmpty([metaEntry?.agentType ?? '', tracked.agent]),
      lifecycle: tracked.lifecycle,
      model: this._resolveFirstNonEmpty([
        metaEntry?.model ?? '',
        metaEntry?.pickedEffortModel ?? '',
        tracked.resolvedModel,
        metaEntry?.fallbackModel ?? '',
        tracked.requestedModel,
      ]),
      name: this._resolveFirstNonEmpty([metaEntry?.description ?? '', tracked.name]),
      sessionId: tracked.key,
      startedAt,
      updatedAt,
    }
  }

  protected _buildMergedCandidateFromMetaOnly(params: {
    metaEntry: ParsedMetaEntry
    parentStartedAt: number
  }): MergedSubagentCandidate {
    const { metaEntry, parentStartedAt } = params
    const lifecycle = this._resolveMetaOnlyLifecycle({ isFinished: metaEntry.isFinished })
    const startedAt = metaEntry.firstTimestampMs ?? parentStartedAt
    const updatedAt = metaEntry.lastTimestampMs ?? metaEntry.firstTimestampMs

    return {
      activityAt: updatedAt,
      agent: metaEntry.agentType,
      lifecycle,
      model: this._resolveFirstNonEmpty([metaEntry.model, metaEntry.pickedEffortModel, metaEntry.fallbackModel]),
      name: metaEntry.description,
      sessionId: metaEntry.agentId,
      startedAt,
      updatedAt,
    }
  }

  protected _resolveMetaOnlyLifecycle(params: { isFinished: boolean }): ClaudeSubagentLifecycle {
    const { isFinished } = params

    if (isFinished) {
      return ClaudeSubagentLifecycle.FINISHED
    }

    return ClaudeSubagentLifecycle.RUNNING
  }

  protected _isActiveCandidate(params: {
    candidate: MergedSubagentCandidate
    parentStartedAt: number
    parentStatus: SessionStatusMapper
  }): boolean {
    const { candidate, parentStartedAt, parentStatus } = params

    if (this._isFromPreviousProcessRun({ activityAt: candidate.activityAt, parentStartedAt })) {
      return false
    }

    switch (candidate.lifecycle) {
      case ClaudeSubagentLifecycle.FINISHED: {
        return false
      }

      case ClaudeSubagentLifecycle.PARKED_ON_BACKGROUND: {
        return parentStatus !== SessionStatusMapper.IDLE
      }

      case ClaudeSubagentLifecycle.RUNNING: {
        return true
      }

      default: {
        throw typeUtil.exhaustiveError('unsupported claude subagent lifecycle [lifecycle]', candidate.lifecycle)
      }
    }
  }

  protected _isFromPreviousProcessRun(params: { activityAt: number | undefined; parentStartedAt: number }): boolean {
    const { activityAt, parentStartedAt } = params

    if (parentStartedAt <= 0 || activityAt === undefined) {
      return false
    }

    return activityAt < parentStartedAt - constant.sessions.claudeSubagents.staleClockToleranceMs
  }

  protected _buildSubagentInfo(params: { candidate: MergedSubagentCandidate }): SessionSubagentInfo {
    const { candidate } = params
    const subagent: SessionSubagentInfo = {
      agent: candidate.agent,
      model: candidate.model,
      name: candidate.name,
      sessionId: candidate.sessionId,
      startedAt: candidate.startedAt,
      status: SessionStatusMapper.BUSY,
    }

    if (candidate.updatedAt === undefined) {
      return subagent
    }

    return { ...subagent, updatedAt: candidate.updatedAt }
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

  protected _extractRegexGroup(params: { regex: RegExp; value: string }): string {
    const { regex, value } = params
    const match = regex.exec(value)

    return match?.[1]?.trim() ?? ''
  }

  protected _tryParseJsonRecord(rawJson: string): Record<string, unknown> | undefined {
    try {
      return objectUtil.asRecord(JSON.parse(rawJson))
    } catch {
      return undefined
    }
  }

  protected _parseTimestampMs(value: unknown): number | undefined {
    if (typeof value !== 'string' || value.trim() === '') {
      return undefined
    }

    const parsedMs = Date.parse(value.trim())

    if (Number.isNaN(parsedMs)) {
      return undefined
    }

    return parsedMs
  }

  protected _resolveFiniteTimestamp(value: unknown): number | undefined {
    if (typeof value === 'number' && Number.isFinite(value)) {
      return value
    }

    return undefined
  }

  protected _resolveMaxTimestamp(left: number | undefined, right: number | undefined): number | undefined {
    if (left === undefined) {
      return right
    }

    if (right === undefined) {
      return left
    }

    return Math.max(left, right)
  }

  protected _resolveNonEmptyString(value: unknown): string {
    if (typeof value === 'string' && value.trim() !== '') {
      return value.trim()
    }

    return ''
  }

  protected _resolvePreferredString(params: { fallback: string; primary: string }): string {
    const { fallback, primary } = params

    if (primary !== '') {
      return primary
    }

    return fallback
  }

  protected _resolveFirstNonEmpty(values: string[]): string {
    return (
      values.find((value) => {
        return value.trim() !== ''
      }) ?? ''
    )
  }
}
