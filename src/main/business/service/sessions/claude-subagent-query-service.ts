import { open, readFile, readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

import {
  type ClaudeSessionSubagentsRaw,
  type ClaudeSubagentMetaRaw,
} from '#src/main/business/service/sessions/claude-subagent-parser-service'
import { JsonlTailReaderService } from '#src/main/lib/jsonl-tail-reader/service'
import { constant } from '#src/main/util/constant'
import { objectUtil } from '#src/main/util/object-util'
import { SessionProviderMapper } from '#src/shared/business/enum/session-provider-mapper-enum'
import { type SessionInfo } from '#src/shared/business/model/session-model'

type JsonlSummary = {
  fallbackModel: string
  firstTimestampMs: number | undefined
  lastTimestampMs: number | undefined
}

type JsonlSummaryCacheEntry = {
  jsonlSummary: JsonlSummary
  mtimeMs: number
  size: number
}

type MetaTextCacheEntry = {
  mtimeMs: number
  size: number
  text: string
}

type ParentEventsCacheEntry = {
  parentEventLines: string[]
  trackedToolUseIds: Set<string>
}

type SessionProjectPaths = {
  subagentsDirPath: string | undefined
  transcriptFilePath: string | undefined
}

export class SessionsClaudeSubagentQueryService {
  protected readonly _homeDir: string
  protected readonly _jsonlSummaryCacheByPath = new Map<string, JsonlSummaryCacheEntry>()
  protected readonly _metaTextCacheByPath = new Map<string, MetaTextCacheEntry>()
  protected readonly _parentEventsCacheByPath = new Map<string, ParentEventsCacheEntry>()
  protected readonly _projectDirCacheByKey = new Map<string, string>()
  protected readonly _tailReaderService = new JsonlTailReaderService()

  constructor(params: { homeDir?: string } = { homeDir: homedir() }) {
    const { homeDir } = params
    this._homeDir = homeDir ?? homedir()
  }

  async fetchSubagentsBySessionId(params: {
    sessions: SessionInfo[]
  }): Promise<Map<string, ClaudeSessionSubagentsRaw>> {
    const { sessions } = params
    const claudeSessions = sessions.filter((session) => {
      return session.provider === SessionProviderMapper.CLAUDE_CODE && session.sessionId.trim() !== ''
    })
    const entries = await Promise.all(
      claudeSessions.map(async (session): Promise<[string, ClaudeSessionSubagentsRaw] | undefined> => {
        const raw = await this._fetchSessionSubagents({ cwd: session.cwd, sessionId: session.sessionId })

        if (raw === undefined) {
          return undefined
        }

        return [session.sessionId, raw]
      }),
    )

    return new Map<string, ClaudeSessionSubagentsRaw>(
      entries.filter((entry): entry is [string, ClaudeSessionSubagentsRaw] => {
        return entry !== undefined
      }),
    )
  }

  protected async _fetchSessionSubagents(params: {
    cwd: string
    sessionId: string
  }): Promise<ClaudeSessionSubagentsRaw | undefined> {
    const { cwd, sessionId } = params
    const projectPaths = await this._resolveSessionProjectPaths({ cwd, sessionId })

    if (projectPaths.subagentsDirPath === undefined && projectPaths.transcriptFilePath === undefined) {
      return undefined
    }

    const [metaEntries, parentEventLines] = await Promise.all([
      this._readMetaEntries({ subagentsDirPath: projectPaths.subagentsDirPath }),
      this._readParentEventLines({ transcriptFilePath: projectPaths.transcriptFilePath }),
    ])

    if (metaEntries.length === 0 && parentEventLines.length === 0) {
      return undefined
    }

    return {
      metaEntries,
      parentEventLines,
      sessionId,
    }
  }

  protected async _resolveSessionProjectPaths(params: {
    cwd: string
    sessionId: string
  }): Promise<SessionProjectPaths> {
    const { cwd, sessionId } = params
    const cacheKey = this._buildSessionProjectPathsCacheKey({ cwd, sessionId })
    const cachedProjectDir = this._projectDirCacheByKey.get(cacheKey)

    if (cachedProjectDir !== undefined) {
      return await this._probeProjectDir({ projectDir: cachedProjectDir, sessionId })
    }

    const projectDir = await this._findSessionProjectDir({ cwd, sessionId })

    if (projectDir === undefined) {
      return { subagentsDirPath: undefined, transcriptFilePath: undefined }
    }

    this._storeProjectDirCacheEntry({ cacheKey, projectDir })

    return await this._probeProjectDir({ projectDir, sessionId })
  }

  protected async _findSessionProjectDir(params: { cwd: string; sessionId: string }): Promise<string | undefined> {
    const { cwd, sessionId } = params
    const projectsRootDir = join(this._homeDir, '.claude', 'projects')

    if (cwd !== '') {
      const directProjectDir = join(projectsRootDir, this._sanitizeProjectDirName(cwd))
      const directPaths = await this._probeProjectDir({ projectDir: directProjectDir, sessionId })

      if (directPaths.subagentsDirPath !== undefined || directPaths.transcriptFilePath !== undefined) {
        return directProjectDir
      }
    }

    return await this._scanProjectsForSessionDir({ projectsRootDir, sessionId })
  }

  protected _buildSessionProjectPathsCacheKey(params: { cwd: string; sessionId: string }): string {
    const { cwd, sessionId } = params

    return JSON.stringify([sessionId, cwd])
  }

  protected _storeProjectDirCacheEntry(params: { cacheKey: string; projectDir: string }): void {
    const { cacheKey, projectDir } = params

    if (this._projectDirCacheByKey.size >= constant.sessions.claudeSubagents.cacheEntryLimit) {
      this._projectDirCacheByKey.clear()
    }

    this._projectDirCacheByKey.set(cacheKey, projectDir)
  }

  protected _sanitizeProjectDirName(cwd: string): string {
    return cwd.replace(constant.sessions.claudeSubagents.projectDirSanitizeRegex, '-')
  }

  protected async _scanProjectsForSessionDir(params: {
    projectsRootDir: string
    sessionId: string
  }): Promise<string | undefined> {
    const { projectsRootDir, sessionId } = params
    const dirNames = await readdir(projectsRootDir).catch(() => {
      return [] as string[]
    })
    const projectDirs = await Promise.all(
      dirNames.map(async (dirName): Promise<string | undefined> => {
        const projectDir = join(projectsRootDir, dirName)
        const projectPaths = await this._probeProjectDir({ projectDir, sessionId })

        return this._resolvePathIfTrue({
          isValid: projectPaths.subagentsDirPath !== undefined || projectPaths.transcriptFilePath !== undefined,
          path: projectDir,
        })
      }),
    )

    return projectDirs.find((projectDir) => {
      return projectDir !== undefined
    })
  }

  protected async _probeProjectDir(params: { projectDir: string; sessionId: string }): Promise<SessionProjectPaths> {
    const { projectDir, sessionId } = params
    const candidateTranscriptPath = join(projectDir, `${sessionId}.jsonl`)
    const candidateSubagentsDirPath = join(projectDir, sessionId, 'subagents')
    const [hasTranscript, hasSubagentsDir] = await Promise.all([
      this._isFileReadable(candidateTranscriptPath),
      this._isDirectoryReadable(candidateSubagentsDirPath),
    ])

    return {
      subagentsDirPath: this._resolvePathIfTrue({ isValid: hasSubagentsDir, path: candidateSubagentsDirPath }),
      transcriptFilePath: this._resolvePathIfTrue({ isValid: hasTranscript, path: candidateTranscriptPath }),
    }
  }

  protected _resolvePathIfTrue(params: { isValid: boolean; path: string }): string | undefined {
    const { isValid, path } = params

    if (isValid) {
      return path
    }

    return undefined
  }

  protected async _isFileReadable(filePath: string): Promise<boolean> {
    try {
      const fileStat = await stat(filePath)

      return fileStat.isFile()
    } catch {
      return false
    }
  }

  protected async _isDirectoryReadable(dirPath: string): Promise<boolean> {
    try {
      const dirStat = await stat(dirPath)

      return dirStat.isDirectory()
    } catch {
      return false
    }
  }

  protected async _readMetaEntries(params: { subagentsDirPath: string | undefined }): Promise<ClaudeSubagentMetaRaw[]> {
    const { subagentsDirPath } = params

    if (subagentsDirPath === undefined) {
      return []
    }

    const fileNames = await readdir(subagentsDirPath).catch(() => {
      return [] as string[]
    })
    const entries = await Promise.all(
      fileNames.map((fileName) => {
        return this._readSingleMetaEntry({ fileName, subagentsDirPath })
      }),
    )

    return entries.filter((entry): entry is ClaudeSubagentMetaRaw => {
      return entry !== undefined
    })
  }

  protected async _readSingleMetaEntry(params: {
    fileName: string
    subagentsDirPath: string
  }): Promise<ClaudeSubagentMetaRaw | undefined> {
    const { fileName, subagentsDirPath } = params
    const match = constant.sessions.claudeSubagents.agentMetaFileRegex.exec(fileName)
    const agentId = match?.[1]

    if (agentId === undefined) {
      return undefined
    }

    const metaFilePath = join(subagentsDirPath, fileName)
    const jsonlFilePath = join(subagentsDirPath, `agent-${agentId}.jsonl`)

    try {
      const metaStat = await stat(metaFilePath)
      const [metaJson, jsonlSummary] = await Promise.all([
        this._readMetaFileText({ filePath: metaFilePath, fileStat: metaStat }),
        this._readJsonlSummary({ jsonlFilePath }),
      ])

      return {
        agentId,
        fallbackModel: jsonlSummary.fallbackModel,
        firstTimestampMs: jsonlSummary.firstTimestampMs ?? this._resolveStatStartMs(metaStat),
        lastTimestampMs: jsonlSummary.lastTimestampMs ?? metaStat.mtimeMs,
        metaJson,
      }
    } catch {
      return undefined
    }
  }

  protected async _readMetaFileText(params: {
    fileStat: { mtimeMs: number; size: number }
    filePath: string
  }): Promise<string> {
    const { fileStat, filePath } = params
    const cachedEntry = this._metaTextCacheByPath.get(filePath)

    if (cachedEntry?.mtimeMs === fileStat.mtimeMs && cachedEntry.size === fileStat.size) {
      return cachedEntry.text
    }

    const text = await readFile(filePath, 'utf8')

    this._storeMetaTextCacheEntry({ filePath, fileStat, text })

    return text
  }

  protected _storeMetaTextCacheEntry(params: {
    fileStat: { mtimeMs: number; size: number }
    filePath: string
    text: string
  }): void {
    const { fileStat, filePath, text } = params

    if (this._metaTextCacheByPath.size >= constant.sessions.claudeSubagents.cacheEntryLimit) {
      this._metaTextCacheByPath.clear()
    }

    this._metaTextCacheByPath.set(filePath, { mtimeMs: fileStat.mtimeMs, size: fileStat.size, text })
  }

  protected async _readJsonlSummary(params: { jsonlFilePath: string }): Promise<JsonlSummary> {
    const { jsonlFilePath } = params

    try {
      const fileStat = await stat(jsonlFilePath)
      const cachedEntry = this._jsonlSummaryCacheByPath.get(jsonlFilePath)

      if (cachedEntry?.mtimeMs === fileStat.mtimeMs && cachedEntry.size === fileStat.size) {
        return cachedEntry.jsonlSummary
      }

      const jsonlSummary = await this._buildJsonlSummary({ fileStat, jsonlFilePath })

      this._storeJsonlSummaryCacheEntry({ fileStat, jsonlFilePath, jsonlSummary })

      return jsonlSummary
    } catch {
      return {
        fallbackModel: '',
        firstTimestampMs: undefined,
        lastTimestampMs: undefined,
      }
    }
  }

  protected async _buildJsonlSummary(params: {
    fileStat: { birthtimeMs: number; mtimeMs: number; size: number }
    jsonlFilePath: string
  }): Promise<JsonlSummary> {
    const { fileStat, jsonlFilePath } = params
    const fallbackStartMs = this._resolveStatStartMs(fileStat)

    if (fileStat.size === 0) {
      return {
        fallbackModel: '',
        firstTimestampMs: fallbackStartMs,
        lastTimestampMs: fileStat.mtimeMs,
      }
    }

    const { headText, tailText } = await this._readHeadAndTailText({ filePath: jsonlFilePath, size: fileStat.size })
    const firstTimestampMs = this._extractFirstTimestampMs(headText) ?? fallbackStartMs
    const lastTimestampMs = this._extractLastTimestampMs(tailText) ?? fileStat.mtimeMs
    const fallbackModel = this._extractLastModel(tailText)

    return {
      fallbackModel,
      firstTimestampMs,
      lastTimestampMs,
    }
  }

  protected _storeJsonlSummaryCacheEntry(params: {
    fileStat: { mtimeMs: number; size: number }
    jsonlFilePath: string
    jsonlSummary: JsonlSummary
  }): void {
    const { fileStat, jsonlFilePath, jsonlSummary } = params

    if (this._jsonlSummaryCacheByPath.size >= constant.sessions.claudeSubagents.cacheEntryLimit) {
      this._jsonlSummaryCacheByPath.clear()
    }

    this._jsonlSummaryCacheByPath.set(jsonlFilePath, {
      jsonlSummary,
      mtimeMs: fileStat.mtimeMs,
      size: fileStat.size,
    })
  }

  protected async _readHeadAndTailText(params: {
    filePath: string
    size: number
  }): Promise<{ headText: string; tailText: string }> {
    const { filePath, size } = params
    const handle = await open(filePath, 'r')

    try {
      const headLength = Math.min(size, constant.sessions.claudeSubagents.jsonlHeadBytes)
      const headBuffer = Buffer.alloc(headLength)
      const headRead = await handle.read(headBuffer, 0, headLength, 0)
      const headText = headBuffer.subarray(0, headRead.bytesRead).toString('utf8')

      const tailLength = Math.min(size, constant.sessions.claudeSubagents.jsonlTailBytes)
      const tailOffset = Math.max(0, size - tailLength)
      const tailBuffer = Buffer.alloc(tailLength)
      const tailRead = await handle.read(tailBuffer, 0, tailLength, tailOffset)
      const tailText = tailBuffer.subarray(0, tailRead.bytesRead).toString('utf8')

      return { headText, tailText }
    } finally {
      await handle.close()
    }
  }

  protected _resolveStatStartMs(fileStat: { birthtimeMs: number; mtimeMs: number }): number {
    if (fileStat.birthtimeMs > 0) {
      return fileStat.birthtimeMs
    }

    return fileStat.mtimeMs
  }

  protected _extractFirstTimestampMs(text: string): number | undefined {
    const matches = [...text.matchAll(constant.sessions.claudeSubagents.jsonTimestampRegex)]
    const rawValue = matches[0]?.[1]

    return this._parseTimestampMs(rawValue)
  }

  protected _extractLastTimestampMs(text: string): number | undefined {
    const matches = [...text.matchAll(constant.sessions.claudeSubagents.jsonTimestampRegex)]
    const rawValue = matches.at(-1)?.[1]

    return this._parseTimestampMs(rawValue)
  }

  protected _extractLastModel(text: string): string {
    const matches = [...text.matchAll(constant.sessions.claudeSubagents.jsonModelRegex)]

    return matches.at(-1)?.[1]?.trim() ?? ''
  }

  protected _parseTimestampMs(rawValue: string | undefined): number | undefined {
    if (rawValue === undefined || rawValue.trim() === '') {
      return undefined
    }

    const parsedMs = Date.parse(rawValue.trim())

    if (Number.isNaN(parsedMs)) {
      return undefined
    }

    return parsedMs
  }

  protected async _readParentEventLines(params: { transcriptFilePath: string | undefined }): Promise<string[]> {
    const { transcriptFilePath } = params

    if (transcriptFilePath === undefined) {
      return []
    }

    try {
      const cachedEntry = this._parentEventsCacheByPath.get(transcriptFilePath)
      const { appendedLines, isReset } = await this._tailReaderService.readAppendedLines({
        filePath: transcriptFilePath,
        isResetRequested: cachedEntry === undefined,
      })

      if (cachedEntry === undefined) {
        return this._resolveParentEventLinesFromAppendedLines({
          appendedLines,
          filePath: transcriptFilePath,
          startEntry: this._createParentEventsEntry(),
        })
      }

      if (!isReset && appendedLines.length === 0) {
        return cachedEntry.parentEventLines
      }

      return this._resolveParentEventLinesFromAppendedLines({
        appendedLines,
        filePath: transcriptFilePath,
        startEntry: this._resolveParentEventsEntry({ cachedEntry, isReset }),
      })
    } catch {
      return []
    }
  }

  protected _resolveParentEventLinesFromAppendedLines(params: {
    appendedLines: string[]
    filePath: string
    startEntry: ParentEventsCacheEntry
  }): string[] {
    const { appendedLines, filePath, startEntry } = params
    const nextEntry = appendedLines.reduce<ParentEventsCacheEntry>((entry, rawLine) => {
      return this._applyParentEventLine({ entry, rawLine })
    }, startEntry)

    this._storeParentEventsCache({ entry: nextEntry, filePath })

    return nextEntry.parentEventLines
  }

  protected _resolveParentEventsEntry(params: {
    cachedEntry: ParentEventsCacheEntry
    isReset: boolean
  }): ParentEventsCacheEntry {
    const { cachedEntry, isReset } = params

    if (isReset) {
      return this._createParentEventsEntry()
    }

    return cachedEntry
  }

  protected _createParentEventsEntry(): ParentEventsCacheEntry {
    return { parentEventLines: [], trackedToolUseIds: new Set<string>() }
  }

  protected _applyParentEventLine(params: { entry: ParentEventsCacheEntry; rawLine: string }): ParentEventsCacheEntry {
    const { entry, rawLine } = params
    const line = rawLine.trim()

    if (line === '') {
      return entry
    }

    const trackedToolUseIds = new Set([
      ...entry.trackedToolUseIds,
      ...this._collectSubagentToolUseIds({ lines: [line] }),
    ])

    if (!this._isRelevantParentEventLine({ line, trackedToolUseIds })) {
      return { parentEventLines: entry.parentEventLines, trackedToolUseIds }
    }

    return { parentEventLines: [...entry.parentEventLines, line], trackedToolUseIds }
  }

  protected _collectSubagentToolUseIds(params: { lines: string[] }): Set<string> {
    const { lines } = params
    const ids = lines.flatMap((line) => {
      if (
        !line.includes('"assistant"') ||
        (!line.includes('"Agent"') && !line.includes('"Task"') && !line.includes('"SendMessage"'))
      ) {
        return []
      }

      const record = this._tryParseJsonRecord(line)

      if (record?.['type'] !== 'assistant') {
        return []
      }

      const message = objectUtil.asRecord(record['message'])
      const content = message?.['content']

      if (!Array.isArray(content)) {
        return []
      }

      return content.flatMap((rawBlock) => {
        const block = objectUtil.asRecord(rawBlock)
        const name = block?.['name']
        const id = block?.['id']

        if (
          block?.['type'] === 'tool_use' &&
          (name === 'Agent' || name === 'Task' || name === 'SendMessage') &&
          typeof id === 'string' &&
          id !== ''
        ) {
          return [id]
        }

        return []
      })
    })

    return new Set(ids)
  }

  protected _isRelevantParentEventLine(params: { line: string; trackedToolUseIds: Set<string> }): boolean {
    const { line, trackedToolUseIds } = params

    if (!constant.sessions.claudeSubagents.parentEventTypeRegex.test(line)) {
      return false
    }

    if (
      line.includes('<task-notification>') ||
      line.includes('"async_launched"') ||
      line.includes('"agentId"') ||
      line.includes('"Agent"') ||
      line.includes('"Task"') ||
      line.includes('"SendMessage"')
    ) {
      return true
    }

    if (trackedToolUseIds.size === 0 || !line.includes('"tool_use_id"')) {
      return false
    }

    return [...trackedToolUseIds].some((toolUseId) => {
      return line.includes(toolUseId)
    })
  }

  protected _tryParseJsonRecord(line: string): Record<string, unknown> | undefined {
    try {
      return objectUtil.asRecord(JSON.parse(line))
    } catch {
      return undefined
    }
  }

  protected _storeParentEventsCache(params: { entry: ParentEventsCacheEntry; filePath: string }): void {
    const { entry, filePath } = params

    if (this._parentEventsCacheByPath.size >= constant.sessions.claudeSubagents.cacheEntryLimit) {
      this._parentEventsCacheByPath.clear()
    }

    this._parentEventsCacheByPath.set(filePath, entry)
  }
}
