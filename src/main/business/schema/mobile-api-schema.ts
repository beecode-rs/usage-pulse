import { z } from 'zod'

import { ProviderIdMapper } from '#src/shared/business/enum/provider-id-mapper-enum'
import { SessionProviderMapper } from '#src/shared/business/enum/session-provider-mapper-enum'
import { SessionStatusMapper } from '#src/shared/business/enum/session-status-mapper-enum'
import { UsageActivityStatus } from '#src/shared/business/enum/usage-activity-status-enum'
import { UsageWarningReasonMapper } from '#src/shared/business/enum/usage-warning-reason-mapper-enum'
import { UsageWindowKindMapper } from '#src/shared/business/enum/usage-window-kind-mapper-enum'
import { type MobileWsMessage } from '#src/shared/business/model/mobile-api-model'
import { type UsageHistoryGroupDetailModel } from '#src/shared/business/model/usage-history-model'

const usageWindowSchema = z.object({
  label: z.string(),
  resetAt: z.number().optional(),
  totalAmount: z.number().optional(),
  usedAmount: z.number().optional(),
  usedPercent: z.number(),
  windowMs: z.number().optional(),
})

export const providerSnapshotSchema = z.object({
  errorMessage: z.string().optional(),
  fetchedAt: z.number().optional(),
  isAutoRefreshPaused: z.boolean().optional(),
  isRefreshing: z.boolean().optional(),
  isTriggering: z.boolean().optional(),
  nextRefreshAt: z.number().optional(),
  providerId: z.enum(ProviderIdMapper),
  refreshIntervalMs: z.number().optional(),
  status: z.enum(UsageActivityStatus),
  trackerId: z.string(),
  trackerName: z.string(),
  triggerErrorMessage: z.string().optional(),
  usage: z.array(usageWindowSchema).optional(),
})
const usageSnapshotSchema = z.object({
  providers: z.array(providerSnapshotSchema),
})
const usageHistoryGroupSchema = z.object({
  windowEndAt: z.number(),
  windowStartAt: z.number(),
})
const usageHistorySampleSchema = z.object({
  fetchedAt: z.number(),
  totalAmount: z.number().optional(),
  usedAmount: z.number().optional(),
  usedPercent: z.number(),
  windowEndAt: z.number(),
  windowKind: z.enum(UsageWindowKindMapper),
  windowStartAt: z.number(),
})

// Plain mirror of UsageHistoryGroupDetailModel (no transforms): both the mobile history route
// and the remote desktop client answer with it, so a remote answer that does not fit is rejected.
export const usageHistoryGroupDetailSchema: z.ZodType<UsageHistoryGroupDetailModel> = z.object({
  group: usageHistoryGroupSchema.optional(),
  groupCount: z.number(),
  groupIndex: z.number(),
  samples: z.array(usageHistorySampleSchema),
})
const sessionTranscriptStatsSchema = z.object({
  aiTitle: z.string(),
  cacheCreationTokens: z.number(),
  cacheReadTokens: z.number(),
  contextSizeTokens: z.number().optional(),
  gitBranch: z.string(),
  inputTokens: z.number(),
  lastActivityAt: z.number().optional(),
  lastPrompt: z.string(),
  model: z.string(),
  outputTokens: z.number(),
  thinkingTokens: z.number(),
  userTurnsCount: z.number(),
  version: z.string(),
})
const sessionSubagentInfoSchema = z.object({
  agent: z.string(),
  model: z.string(),
  name: z.string(),
  sessionId: z.string(),
  startedAt: z.number(),
  status: z.enum(SessionStatusMapper),
  updatedAt: z.number().optional(),
})
const sessionInfoSchema = z.object({
  cwd: z.string(),
  hostId: z.string().optional(),
  hostLabel: z.string().optional(),
  kind: z.string(),
  machineHostname: z.string().optional(),
  name: z.string(),
  ownStatus: z.enum(SessionStatusMapper).optional(),
  pid: z.number().optional(),
  provider: z.enum(SessionProviderMapper),
  sessionId: z.string(),
  startedAt: z.number(),
  status: z.enum(SessionStatusMapper),
  subagents: z.array(sessionSubagentInfoSchema).optional(),
  transcript: sessionTranscriptStatsSchema.optional(),
})
const unreachableHostSchema = z.object({
  errorMessage: z.string(),
  hostId: z.string(),
  hostLabel: z.string(),
})
const sessionSnapshotSchema = z.object({
  errorMessage: z.string().optional(),
  fetchedAt: z.number(),
  sessions: z.array(sessionInfoSchema),
  unreachableHosts: z.array(unreachableHostSchema),
})
const usageWarningSchema = z.object({
  errorMessage: z.string().optional(),
  reason: z.enum(UsageWarningReasonMapper),
  trackerId: z.string(),
  trackerName: z.string(),
  usedPercent: z.number().optional(),
  windowLabel: z.string().optional(),
})
const stateMessageSchema = z.object({
  dashboardIdleGroupAfterMs: z.number().optional(),
  sessions: sessionSnapshotSchema.nullable(),
  type: z.literal('state'),
  usage: usageSnapshotSchema,
})
const usageSnapshotMessageSchema = z.object({
  type: z.literal('usage-snapshot'),
  usage: usageSnapshotSchema,
})
const sessionsSnapshotMessageSchema = z.object({
  sessions: sessionSnapshotSchema,
  type: z.literal('sessions-snapshot'),
})
const sessionFinishedMessageSchema = z.object({
  session: sessionInfoSchema,
  type: z.literal('session-finished'),
})
const sessionWaitingMessageSchema = z.object({
  session: sessionInfoSchema,
  type: z.literal('session-waiting'),
})
const usageWarningMessageSchema = z.object({
  type: z.literal('usage-warning'),
  warning: usageWarningSchema,
})
const heartbeatMessageSchema = z.object({
  at: z.number(),
  type: z.literal('heartbeat'),
})

export const mobileWsMessageSchema: z.ZodType<MobileWsMessage> = z.discriminatedUnion('type', [
  heartbeatMessageSchema,
  sessionFinishedMessageSchema,
  sessionWaitingMessageSchema,
  sessionsSnapshotMessageSchema,
  stateMessageSchema,
  usageSnapshotMessageSchema,
  usageWarningMessageSchema,
])
