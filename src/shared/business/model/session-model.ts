import { type SessionProviderMapper } from '#src/shared/business/enum/session-provider-mapper-enum'
import { type SessionStatusMapper } from '#src/shared/business/enum/session-status-mapper-enum'

export type SessionTranscriptStats = {
  aiTitle: string
  cacheCreationTokens: number
  cacheReadTokens: number
  contextSizeTokens?: number
  gitBranch: string
  inputTokens: number
  lastActivityAt?: number
  lastPrompt: string
  model: string
  outputTokens: number
  thinkingTokens: number
  userTurnsCount: number
  version: string
}

export type SessionSubagentInfo = {
  agent: string
  model: string
  name: string
  sessionId: string
  startedAt: number
  status: SessionStatusMapper
  updatedAt?: number
}

export type SessionInfo = {
  cwd: string
  hostId?: string
  hostLabel?: string
  kind: string
  machineHostname?: string
  name: string
  ownStatus?: SessionStatusMapper
  pid?: number
  provider: SessionProviderMapper
  sessionId: string
  startedAt: number
  status: SessionStatusMapper
  subagents?: SessionSubagentInfo[]
  transcript?: SessionTranscriptStats
}

export type UnreachableHost = {
  errorMessage: string
  hostId: string
  hostLabel: string
}

export type SessionSnapshot = {
  errorMessage?: string
  fetchedAt: number
  sessions: SessionInfo[]
  unreachableHosts: UnreachableHost[]
}

export type SessionsFetchedUpdate = {
  fetchedAt: number
  refreshIntervalMs: number
}

export type SessionsFetchedUpdateListener = (update: SessionsFetchedUpdate) => void

export type SessionsUpdateListener = (snapshot: SessionSnapshot) => void
