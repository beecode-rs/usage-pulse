import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { usageHistoryRepoSingleton } from '#src/main/business/repo/usage-history-repo-singleton'
import { entityList } from '#src/main/dal/typeorm/entity/entity-list'
import { dataSourceSingleton } from '#src/main/lib/typeorm/data-source/singleton'
import { UsageWindowKindMapper } from '#src/shared/business/enum/usage-window-kind-mapper-enum'
import {
  type UsageHistoryGroupModel,
  type UsageHistorySampleModel,
} from '#src/shared/business/model/usage-history-model'

type SampleInput = { fetchedAt: number; totalAmount?: number; usedAmount?: number; usedPercent: number }

type FrameInput = { samples: SampleInput[]; windowEndAt: number; windowStartAt: number }

type FrameQuery = { trackerId: string; windowKind: UsageWindowKindMapper }

const runWithTempDatabase = async <T>(run: () => Promise<T>): Promise<T> => {
  const folder = mkdtempSync(join(tmpdir(), 'usage-pulse-history-repo-'))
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

const storeFrames = async (params: FrameQuery & { frames: FrameInput[] }): Promise<void> => {
  const { frames, trackerId, windowKind } = params
  const models = frames.flatMap((frame) => {
    const { samples, windowEndAt, windowStartAt } = frame

    return samples.map((sample) => ({ ...sample, trackerId, windowEndAt, windowKind, windowStartAt }))
  })

  await usageHistoryRepoSingleton().createMany({ models })
}

const readFrame = async (
  params: FrameQuery & { frame: UsageHistoryGroupModel },
): Promise<UsageHistorySampleModel[]> => {
  const { frame, trackerId, windowKind } = params
  const { windowEndAt, windowStartAt } = frame

  return await usageHistoryRepoSingleton().findManyByFrame({ trackerId, windowEndAt, windowKind, windowStartAt })
}

export const usageHistoryRepoContractHarness = {
  createManyIgnoresDuplicate: async (): Promise<{
    frames: UsageHistoryGroupModel[]
    samples: UsageHistorySampleModel[]
  }> => {
    return await runWithTempDatabase(async () => {
      const query: FrameQuery = { trackerId: 'tracker-a', windowKind: UsageWindowKindMapper.FIVE_HOUR_WINDOW }
      const frame: UsageHistoryGroupModel = { windowEndAt: 5000, windowStartAt: 1000 }
      const models = [{ ...frame, ...query, fetchedAt: 1000, usedPercent: 10 }]
      const repo = usageHistoryRepoSingleton()

      await repo.createMany({ models })
      await repo.createMany({ models })

      const frames = await repo.findFrames(query)

      return { frames, samples: await readFrame({ ...query, frame }) }
    })
  },
  findFramesNewestFirst: async (params: FrameQuery & { frames: FrameInput[] }): Promise<UsageHistoryGroupModel[]> => {
    const { frames, ...query } = params

    return await runWithTempDatabase(async () => {
      await storeFrames({ ...query, frames })

      return await usageHistoryRepoSingleton().findFrames(query)
    })
  },
  findManyByFrameOldestFirst: async (): Promise<UsageHistorySampleModel[]> => {
    return await runWithTempDatabase(async () => {
      const query: FrameQuery = { trackerId: 'tracker-a', windowKind: UsageWindowKindMapper.FIVE_HOUR_WINDOW }
      const frame: UsageHistoryGroupModel = { windowEndAt: 5000, windowStartAt: 1000 }

      await storeFrames({
        ...query,
        frames: [
          {
            samples: [
              { fetchedAt: 3000, totalAmount: 100, usedAmount: 30, usedPercent: 30 },
              { fetchedAt: 1000, totalAmount: 100, usedAmount: 10, usedPercent: 10 },
              { fetchedAt: 2000, usedPercent: 20 },
            ],
            ...frame,
          },
        ],
      })

      return await readFrame({ ...query, frame })
    })
  },
  framesDoNotMixAcrossTrackersOrKinds: async (): Promise<{
    trackerAFiveHour: UsageHistoryGroupModel[]
    trackerAWeekly: UsageHistoryGroupModel[]
    trackerBFiveHour: UsageHistoryGroupModel[]
  }> => {
    return await runWithTempDatabase(async () => {
      const repo = usageHistoryRepoSingleton()
      const trackerAFiveHour: FrameQuery = {
        trackerId: 'tracker-a',
        windowKind: UsageWindowKindMapper.FIVE_HOUR_WINDOW,
      }
      const trackerAWeekly: FrameQuery = { trackerId: 'tracker-a', windowKind: UsageWindowKindMapper.WEEKLY_LIMIT }
      const trackerBFiveHour: FrameQuery = {
        trackerId: 'tracker-b',
        windowKind: UsageWindowKindMapper.FIVE_HOUR_WINDOW,
      }
      const frameOf = (windowStartAt: number): FrameInput => ({
        samples: [{ fetchedAt: 1000, usedPercent: 10 }],
        windowEndAt: 9000,
        windowStartAt,
      })

      await storeFrames({ ...trackerAFiveHour, frames: [frameOf(1000)] })
      await storeFrames({ ...trackerAWeekly, frames: [frameOf(2000)] })
      await storeFrames({ ...trackerBFiveHour, frames: [frameOf(3000)] })

      return {
        trackerAFiveHour: await repo.findFrames(trackerAFiveHour),
        trackerAWeekly: await repo.findFrames(trackerAWeekly),
        trackerBFiveHour: await repo.findFrames(trackerBFiveHour),
      }
    })
  },
  removeAllRemovesEverySample: async (): Promise<{
    trackerAFrames: UsageHistoryGroupModel[]
    trackerBFrames: UsageHistoryGroupModel[]
  }> => {
    return await runWithTempDatabase(async () => {
      const repo = usageHistoryRepoSingleton()
      const trackerAFiveHour: FrameQuery = {
        trackerId: 'tracker-a',
        windowKind: UsageWindowKindMapper.FIVE_HOUR_WINDOW,
      }
      const trackerBFiveHour: FrameQuery = {
        trackerId: 'tracker-b',
        windowKind: UsageWindowKindMapper.FIVE_HOUR_WINDOW,
      }
      const frame: FrameInput = {
        samples: [{ fetchedAt: 1000, usedPercent: 10 }],
        windowEndAt: 5000,
        windowStartAt: 1000,
      }

      await storeFrames({ ...trackerAFiveHour, frames: [frame] })
      await storeFrames({ ...trackerBFiveHour, frames: [frame] })
      await repo.removeAll()

      return {
        trackerAFrames: await repo.findFrames(trackerAFiveHour),
        trackerBFrames: await repo.findFrames(trackerBFiveHour),
      }
    })
  },
  removeOlderThanRemovesOnlyOlder: async (): Promise<{
    frames: UsageHistoryGroupModel[]
    samples: UsageHistorySampleModel[]
  }> => {
    return await runWithTempDatabase(async () => {
      const query: FrameQuery = { trackerId: 'tracker-a', windowKind: UsageWindowKindMapper.FIVE_HOUR_WINDOW }
      const frame: UsageHistoryGroupModel = { windowEndAt: 5000, windowStartAt: 1000 }
      const repo = usageHistoryRepoSingleton()

      await storeFrames({
        ...query,
        frames: [
          {
            samples: [
              { fetchedAt: 1000, usedPercent: 10 },
              { fetchedAt: 2000, usedPercent: 20 },
            ],
            ...frame,
          },
        ],
      })
      await repo.removeOlderThan({ fetchedAt: 1500 })

      const frames = await repo.findFrames(query)

      return { frames, samples: await readFrame({ ...query, frame }) }
    })
  },
}
