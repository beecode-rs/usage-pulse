import { ProviderIdMapper } from '#src/shared/business/enum/provider-id-mapper-enum'
import { ScheduleTriggerDayMapper } from '#src/shared/business/enum/schedule-trigger-day-mapper-enum'
import { SoundNameMapper } from '#src/shared/business/enum/sound-name-mapper-enum'
import { UsageWindowKindMapper } from '#src/shared/business/enum/usage-window-kind-mapper-enum'
import type { ProviderCatalogEntry } from '#src/shared/business/model/provider-catalog-model'
import type { ScheduleTriggerPreset } from '#src/shared/business/model/schedule-trigger-model'
import type { TrackerTriggerDefaults } from '#src/shared/business/model/tracker-trigger-model'

const fiveHourWindowMs = 5 * 60 * 60 * 1000

const trackerTriggerDefaultPrompt = 'what is your name, only name'

const trackerTriggerClaudeCommandTemplate = 'claude -p {prompt} --model {model}'

const trackerTriggerZaiChatCompletionsUrl = 'https://api.z.ai/api/coding/paas/v4/chat/completions'

const trackerTriggerZaiRequestTemplate = `POST ${trackerTriggerZaiChatCompletionsUrl} with model {model} and prompt {prompt}`

const trackerTriggerDefaultsByProviderId: Record<ProviderIdMapper, TrackerTriggerDefaults> = {
  [ProviderIdMapper.CLAUDE]: {
    commandTemplate: trackerTriggerClaudeCommandTemplate,
    defaultModel: 'haiku',
    defaultPrompt: trackerTriggerDefaultPrompt,
  },
  [ProviderIdMapper.ZAI]: {
    commandTemplate: trackerTriggerZaiRequestTemplate,
    defaultModel: 'glm-5.3-flash',
    defaultPrompt: trackerTriggerDefaultPrompt,
  },
}

const usageWindowKindLabels: Record<UsageWindowKindMapper, string> = {
  [UsageWindowKindMapper.FIVE_HOUR_WINDOW]: '5-hour window',
  [UsageWindowKindMapper.MCP_QUOTA]: 'MCP quota',
  [UsageWindowKindMapper.WEEKLY_LIMIT]: 'Weekly',
}

const maxWindowScheduleTriggerPreset: ScheduleTriggerPreset = {
  days: [
    ScheduleTriggerDayMapper.MONDAY,
    ScheduleTriggerDayMapper.TUESDAY,
    ScheduleTriggerDayMapper.WEDNESDAY,
    ScheduleTriggerDayMapper.THURSDAY,
    ScheduleTriggerDayMapper.FRIDAY,
  ],
  times: ['07:00', '12:02', '17:05'],
}

const providerCatalog: ProviderCatalogEntry[] = [
  {
    defaultOffHoursRefreshIntervalMs: 1_200_000,
    defaultWorkHoursRefreshIntervalMs: 600_000,
    description: 'Usage limits from your Claude coding plan',
    id: ProviderIdMapper.CLAUDE,
    name: 'Claude',
  },
  {
    defaultOffHoursRefreshIntervalMs: 1_200_000,
    defaultWorkHoursRefreshIntervalMs: 600_000,
    description: 'Usage limits from your GLM coding plan',
    id: ProviderIdMapper.ZAI,
    name: 'z.ai',
  },
]

export const constant = {
  claudeSystemAccessToken: {
    cliTokenRefresh: {
      defaultCommand: 'claude -p "what is your name, only name" --model haiku',
      defaultIsEnabled: false,
      timeoutMs: 60000,
    },
    keychainRead: {
      attemptsCount: 3,
      retryDelayMs: 1000,
      timeoutMs: 10000,
    },
  },
  dashboardIdleGroup: {
    defaultMs: 10 * 60_000,
    maxMs: 240 * 60_000,
    minMs: 0,
  },
  fiveHourWindowMs,
  maxWindowScheduleTriggerPreset,
  mobileServer: {
    defaultIsEnabled: false,
    defaultPort: 8787,
    heartbeatIntervalMs: 30_000,
    maxPort: 65_535,
    maxRequestBodyBytes: 10_000,
    minPort: 1024,
    unknownUserAgent: 'unknown',
  },
  planner: {
    dayMs: 86_400_000,
    firstTrigger: {
      defaultMs: 25_200_000,
    },
    lunchDurationMs: 3_600_000,
    lunchStart: {
      defaultMs: 46_800_000,
    },
    windowDurationMs: fiveHourWindowMs,
    workDuration: {
      defaultMs: 28_800_000,
    },
    workStart: {
      defaultMs: 36_000_000,
    },
  },
  providerCatalog,
  remoteServer: {
    description: 'Usage trackers of another Usage Pulse desktop, read through its mobile API',
    name: 'Remote desktop',
  },
  scheduleTrigger: {
    days: Object.values(ScheduleTriggerDayMapper),
    run: {
      exitCodeTimedOut: 124,
      log: {
        readEntryLimit: 200,
        rotateKeepLineCount: 2000,
        rotateMaxBytes: 5 * 1024 * 1024,
        snippetMaxLength: 2048,
      },
    },
    staleSkip: {
      defaultMs: 1_800_000,
    },
    timeout: {
      defaultMs: 5 * 60 * 1000,
      maxMs: 60 * 60 * 1000,
      minMs: 60 * 1000,
    },
  },
  scheduling: {
    defaultIsEnabled: false,
  },
  sessionFinishedPulse: {
    defaultMs: 30_000,
    maxMs: 60_000,
    minMs: 0,
  },
  sessionFinishedSound: {
    defaultId: SoundNameMapper.SUCCESS,
  },
  sessionsAutoRefresh: {
    defaultIsPaused: false,
  },
  sessionsRefreshInterval: {
    defaultMs: 5_000,
    maxMs: 300_000,
    minMs: 2_000,
  },
  sessionStuck: {
    minInactivityMs: 30 * 60 * 1000,
  },
  sevenDayWindowMs: 7 * 24 * 60 * 60 * 1000,
  soundVolume: {
    defaultPercent: 40,
    maxPercent: 100,
    minPercent: 0,
  },
  thirtyDayWindowMs: 30 * 24 * 60 * 60 * 1000,
  trackerRefreshInterval: {
    maxMs: 3_600_000,
    minMs: 60_000,
  },
  trackerTrigger: {
    defaultsByProviderId: trackerTriggerDefaultsByProviderId,
    placeholderRegex: /\{(prompt|model)\}/g,
    timeoutMs: 60_000,
    zaiChatCompletionsUrl: trackerTriggerZaiChatCompletionsUrl,
  },
  trackerWorkHours: {
    default: {
      endMs: 18 * 60 * 60 * 1000,
      startMs: 10 * 60 * 60 * 1000,
    },
    maxMs: 23 * 60 * 60 * 1000 + 59 * 60 * 1000,
    minMs: 0,
  },
  twentyFourHourTimeRegex: /^([01]\d|2[0-3]):[0-5]\d$/,
  usageHistory: {
    defaultIsEnabled: true,
  },
  usageResetSound: {
    defaultId: SoundNameMapper.FANFARE,
  },
  usageSeverityThresholds: {
    fillingUpPercent: 70,
    highUsagePercent: 85,
    limitReachedPercent: 95,
  },
  usageWindowKind: {
    labels: usageWindowKindLabels,
  },
  waitingSound: {
    defaultId: SoundNameMapper.CHIME,
  },
}
