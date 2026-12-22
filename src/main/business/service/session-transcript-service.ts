import { homedir } from 'node:os'
import { join } from 'node:path'

import { ClaudeTranscriptParserService } from '#src/main/lib/claude-transcript-parser/service'
import { JsonlTailReaderService } from '#src/main/lib/jsonl-tail-reader/service'
import { constant } from '#src/main/util/constant'
import { SessionProviderMapper } from '#src/shared/business/enum/session-provider-mapper-enum'
import { type SessionInfo, type SessionTranscriptStats } from '#src/shared/business/model/session-model'

type TranscriptParseState = ReturnType<ClaudeTranscriptParserService['createParseState']>

type TranscriptCacheEntry = {
  parseState: TranscriptParseState
  transcript: SessionTranscriptStats | undefined
}

export class SessionTranscriptService {
  protected readonly _cacheByPath = new Map<string, TranscriptCacheEntry>()
  protected readonly _homeDir: string
  protected readonly _parserService = new ClaudeTranscriptParserService()
  protected readonly _tailReaderService = new JsonlTailReaderService()

  constructor(params: { homeDir: string } = { homeDir: homedir() }) {
    const { homeDir } = params
    this._homeDir = homeDir
  }

  async enrichSessions(params: { sessions: SessionInfo[] }): Promise<SessionInfo[]> {
    const { sessions } = params

    return Promise.all(
      sessions.map((session) => {
        return this._enrichSession({ session })
      }),
    )
  }

  protected async _enrichSession(params: { session: SessionInfo }): Promise<SessionInfo> {
    const { session } = params
    if (session.provider !== SessionProviderMapper.CLAUDE_CODE || session.hostId !== undefined) {
      return session
    }

    const transcript = await this._resolveTranscript({
      cwd: session.cwd,
      sessionId: session.sessionId,
    })

    if (transcript === undefined) {
      return session
    }

    return { ...session, transcript }
  }

  protected _resolveDisplayableTranscript(params: {
    stats: SessionTranscriptStats
  }): SessionTranscriptStats | undefined {
    const { stats } = params
    if (this._parserService.hasSignal(stats)) {
      return stats
    }

    return undefined
  }

  protected _resolveTranscriptFilePath(params: { cwd: string; sessionId: string }): string {
    const { cwd, sessionId } = params
    const projectDirName = cwd.replaceAll('/', '-')

    return join(this._homeDir, '.claude', 'projects', projectDirName, `${sessionId}.jsonl`)
  }

  protected async _resolveTranscript(params: {
    cwd: string
    sessionId: string
  }): Promise<SessionTranscriptStats | undefined> {
    const { cwd, sessionId } = params
    if (cwd === '' || sessionId === '') {
      return undefined
    }

    const filePath = this._resolveTranscriptFilePath({ cwd, sessionId })

    try {
      const cachedEntry = this._cacheByPath.get(filePath)
      const { appendedLines, isReset } = await this._tailReaderService.readAppendedLines({
        filePath,
        isResetRequested: cachedEntry === undefined,
      })

      if (cachedEntry === undefined) {
        return this._resolveTranscriptFromAppendedLines({
          appendedLines,
          filePath,
          startParseState: this._parserService.createParseState(),
        })
      }

      if (!isReset && appendedLines.length === 0) {
        return cachedEntry.transcript
      }

      return this._resolveTranscriptFromAppendedLines({
        appendedLines,
        filePath,
        startParseState: this._resolveParseState({ cachedEntry, isReset }),
      })
    } catch {
      return undefined
    }
  }

  protected _resolveTranscriptFromAppendedLines(params: {
    appendedLines: string[]
    filePath: string
    startParseState: TranscriptParseState
  }): SessionTranscriptStats | undefined {
    const { appendedLines, filePath, startParseState } = params
    const parseState = appendedLines.reduce<TranscriptParseState>((state, line) => {
      return this._parserService.applyLine({ line, state })
    }, startParseState)
    const parsedStats = this._parserService.resolveStats({ state: parseState })
    const transcript = this._resolveDisplayableTranscript({ stats: parsedStats })

    this._storeCacheEntry({ filePath, parseState, transcript })

    return transcript
  }

  protected _resolveParseState(params: { cachedEntry: TranscriptCacheEntry; isReset: boolean }): TranscriptParseState {
    const { cachedEntry, isReset } = params

    if (isReset) {
      return this._parserService.createParseState()
    }

    return cachedEntry.parseState
  }

  protected _storeCacheEntry(params: {
    filePath: string
    parseState: TranscriptParseState
    transcript: SessionTranscriptStats | undefined
  }): void {
    const { filePath, parseState, transcript } = params
    if (this._cacheByPath.size >= constant.sessionTranscript.cacheEntryLimit) {
      this._cacheByPath.clear()
    }

    this._cacheByPath.set(filePath, { parseState, transcript })
  }
}
