import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { vi } from 'vitest'

import { settingsRepoSingleton } from '#src/main/business/repo/settings-repo-singleton'
import { usageHistoryRepoSingleton } from '#src/main/business/repo/usage-history-repo-singleton'
import { _UsageHistoryService } from '#src/main/business/service/usage-history-service-singleton'
import { entityList } from '#src/main/dal/typeorm/entity/entity-list'
import { dataSourceSingleton } from '#src/main/lib/typeorm/data-source/singleton'
import { constant } from '#src/main/util/constant'
import { ProviderIdMapper } from '#src/shared/business/enum/provider-id-mapper-enum'
import { UsageActivityStatus } from '#src/shared/business/enum/usage-activity-status-enum'
import { UsageWindowKindMapper } from '#src/shared/business/enum/usage-window-kind-mapper-enum'
import { SettingsModel } from '#src/shared/business/model/settings-model'
import { type UsageHistoryGroupDetailModel } from '#src/shared/business/model/usage-history-model'
import { type ProviderSnapshot, type UsageSnapshot } from '#src/shared/business/model/usage-model'
import { constant as sharedConstant } from '#src/shared/util/constant'

type WindowInput = { label: string; resetAt?: number; usedPercent: number; windowMs?: number }

type ProviderInput = { fetchedAt?: number; remoteServerId?: string; usage?: WindowInput[] }

const TRACKER_ID = 'tracker-a'
const DAY_MS = 24 * 60 * 60 * 1000
const FIVE_HOUR_LABEL = sharedConstant.usageWindowKind.labels[UsageWindowKindMapper.FIVE_HOUR_WINDOW]

const toProvider = (input: ProviderInput): ProviderSnapshot => ({
  fetchedAt: input.fetchedAt,
  providerId: ProviderIdMapper.CLAUDE,
  remoteServerId: input.remoteServerId,
  status: UsageActivityStatus.OK,
  trackerId: TRACKER_ID,
  trackerName: 'Tracker A',
  usage: input.usage,
})

const toSnapshot = (provider: ProviderInput): UsageSnapshot => ({ providers: [toProvider(provider)] })

const framedWindow = (params: { resetAt: number; usedPercent: number; windowMs?: number }): WindowInput => ({
  label: FIVE_HOUR_LABEL,
  resetAt: params.resetAt,
  usedPercent: params.usedPercent,
  windowMs: params.windowMs,
})

/** The facts of a history group as top-level scalars and scalar arrays, which the contract compares. */
type HistorySummary = {
  groupCount: number
  groupIndex: number
  groupWindowEndAt: number | undefined
  groupWindowStartAt: number | undefined
  sampleFetchedAts: number[]
  usedPercents: number[]
}

const toSummary = (history: UsageHistoryGroupDetailModel): HistorySummary => {
  const { group, samples } = history

  return {
    groupCount: history.groupCount,
    groupIndex: history.groupIndex,
    groupWindowEndAt: group?.windowEndAt,
    groupWindowStartAt: group?.windowStartAt,
    sampleFetchedAts: samples.map((sample) => sample.fetchedAt),
    usedPercents: samples.map((sample) => sample.usedPercent),
  }
}

const readHistory = async (params: { groupIndex?: number } = {}): Promise<HistorySummary> => {
  const history = await new _UsageHistoryService().getHistoryGroup({
    groupIndex: params.groupIndex ?? 0,
    trackerId: TRACKER_ID,
    windowKind: UsageWindowKindMapper.FIVE_HOUR_WINDOW,
  })

  return toSummary(history)
}

const runWithTempDatabase = async <T>(run: () => Promise<T>): Promise<T> => {
  const folder = mkdtempSync(join(tmpdir(), 'usage-pulse-history-service-'))
  const dataSource = dataSourceSingleton().setup({
    database: join(folder, 'usage-history.sqlite'),
    entities: entityList,
  })

  try {
    await dataSource.initialize()

    return await run()
  } finally {
    await dataSource.destroy()
    rmSync(folder, { force: true, recursive: true })
  }
}

// The service asks the settings repo on every snapshot whether history is enabled, and no scenario
// initializes settings: the repo answers the given switch for as long as the batch is recorded.
const record = async (params: {
  isUsageHistoryEnabled?: boolean
  service: _UsageHistoryService
  snapshots: UsageSnapshot[]
}): Promise<void> => {
  const { isUsageHistoryEnabled = sharedConstant.usageHistory.defaultIsEnabled, service, snapshots } = params
  const settings = new SettingsModel({ settings: { ...new SettingsModel(), isUsageHistoryEnabled } })
  const fetchSpy = vi.spyOn(settingsRepoSingleton(), 'fetch').mockReturnValue(settings)

  try {
    await snapshots.reduce(
      (previous, snapshot) => previous.then(() => service.recordFetchedSnapshot({ snapshot })),
      Promise.resolve(),
    )
  } finally {
    fetchSpy.mockRestore()
  }
}

export const usageHistoryServiceContractHarness = {
  answersTheEmptyShapeForATrackerWithoutHistory: async (): Promise<HistorySummary> => {
    return await runWithTempDatabase(async () => readHistory({ groupIndex: 3 }))
  },
  clampsAGroupIndexPastTheEnd: async (): Promise<HistorySummary> => {
    return await runWithTempDatabase(async () => {
      const service = new _UsageHistoryService()

      await record({
        service,
        snapshots: [
          toSnapshot({ fetchedAt: 1000, usage: [framedWindow({ resetAt: 5000, usedPercent: 10, windowMs: 4000 })] }),
          toSnapshot({ fetchedAt: 2000, usage: [framedWindow({ resetAt: 9000, usedPercent: 20, windowMs: 4000 })] }),
        ],
      })

      return await readHistory({ groupIndex: 10 })
    })
  },
  recordsAgainAfterClearHistory: async (): Promise<HistorySummary> => {
    return await runWithTempDatabase(async () => {
      const service = new _UsageHistoryService()
      const snapshot = toSnapshot({
        fetchedAt: 1000,
        usage: [framedWindow({ resetAt: 5000, usedPercent: 10, windowMs: 4000 })],
      })

      await record({ service, snapshots: [snapshot] })
      await service.clearHistory()
      await record({ service, snapshots: [snapshot] })

      return await readHistory()
    })
  },
  recordsAgainAfterReEnabling: async (): Promise<HistorySummary> => {
    return await runWithTempDatabase(async () => {
      const service = new _UsageHistoryService()
      const window = { resetAt: 5000, windowMs: 4000 }

      await record({
        isUsageHistoryEnabled: false,
        service,
        snapshots: [toSnapshot({ fetchedAt: 1000, usage: [framedWindow({ ...window, usedPercent: 10 })] })],
      })
      await record({
        service,
        snapshots: [toSnapshot({ fetchedAt: 2000, usage: [framedWindow({ ...window, usedPercent: 20 })] })],
      })

      return await readHistory()
    })
  },
  recordsAnotherSampleForALaterFetch: async (): Promise<HistorySummary> => {
    return await runWithTempDatabase(async () => {
      const service = new _UsageHistoryService()
      const window = { resetAt: 5000, windowMs: 4000 }

      await record({
        service,
        snapshots: [
          toSnapshot({ fetchedAt: 1000, usage: [framedWindow({ ...window, usedPercent: 10 })] }),
          toSnapshot({ fetchedAt: 2000, usage: [framedWindow({ ...window, usedPercent: 20 })] }),
        ],
      })

      return await readHistory()
    })
  },
  recordsOneFetchForTheSameSnapshot: async (): Promise<HistorySummary> => {
    return await runWithTempDatabase(async () => {
      const service = new _UsageHistoryService()
      const snapshot = toSnapshot({
        fetchedAt: 1000,
        usage: [framedWindow({ resetAt: 5000, usedPercent: 10, windowMs: 4000 })],
      })

      await record({ service, snapshots: [snapshot, snapshot] })

      return await readHistory()
    })
  },
  removesSamplesOlderThanRetention: async (): Promise<{ groupCount: number; usedPercents: number[] }> => {
    return await runWithTempDatabase(async () => {
      const now = Date.now()
      const windowMs = 4000
      const service = new _UsageHistoryService()

      await usageHistoryRepoSingleton().createMany({
        models: [
          {
            fetchedAt: now - (constant.usageHistory.retentionDays + 1) * DAY_MS,
            trackerId: TRACKER_ID,
            usedPercent: 99,
            windowEndAt: now,
            windowKind: UsageWindowKindMapper.FIVE_HOUR_WINDOW,
            windowStartAt: now - windowMs,
          },
        ],
      })
      await record({
        service,
        snapshots: [toSnapshot({ fetchedAt: now, usage: [framedWindow({ resetAt: now, usedPercent: 10, windowMs })] })],
      })

      const history = await readHistory()

      return { groupCount: history.groupCount, usedPercents: history.usedPercents }
    })
  },
  skipsAnUnknownLabel: async (): Promise<HistorySummary> => {
    return await runWithTempDatabase(async () => {
      const service = new _UsageHistoryService()

      await record({
        service,
        snapshots: [
          toSnapshot({
            fetchedAt: 1000,
            usage: [{ label: 'no such window', resetAt: 5000, usedPercent: 10, windowMs: 4000 }],
          }),
        ],
      })

      return await readHistory()
    })
  },
  skipsARemoteProvider: async (): Promise<HistorySummary> => {
    return await runWithTempDatabase(async () => {
      const service = new _UsageHistoryService()

      await record({
        service,
        snapshots: [
          toSnapshot({
            fetchedAt: 1000,
            remoteServerId: 'remote-a',
            usage: [framedWindow({ resetAt: 5000, usedPercent: 10, windowMs: 4000 })],
          }),
        ],
      })

      return await readHistory()
    })
  },
  skipsAWindowWithoutResetAt: async (): Promise<HistorySummary> => {
    return await runWithTempDatabase(async () => {
      const service = new _UsageHistoryService()

      await record({
        service,
        snapshots: [
          toSnapshot({
            fetchedAt: 1000,
            usage: [
              { label: FIVE_HOUR_LABEL, usedPercent: 10, windowMs: 4000 },
              framedWindow({ resetAt: 5000, usedPercent: 20, windowMs: 4000 }),
            ],
          }),
        ],
      })

      return await readHistory()
    })
  },
  skipsRecordingWhileDisabled: async (): Promise<HistorySummary> => {
    return await runWithTempDatabase(async () => {
      const service = new _UsageHistoryService()

      await record({
        isUsageHistoryEnabled: false,
        service,
        snapshots: [
          toSnapshot({ fetchedAt: 1000, usage: [framedWindow({ resetAt: 5000, usedPercent: 10, windowMs: 4000 })] }),
        ],
      })

      return await readHistory()
    })
  },
}
