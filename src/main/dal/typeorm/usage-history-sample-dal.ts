import { LessThan, type QueryDeepPartialEntity } from 'typeorm'

import { type IUsageHistoryDal } from '#src/main/business/repo/usage-history-repo-singleton'
import { UsageHistorySampleEntity } from '#src/main/dal/typeorm/entity/usage-history-sample-entity'
import { BaseDal } from '#src/main/lib/typeorm/base/dal'
import { type UsageWindowKindMapper } from '#src/shared/business/enum/usage-window-kind-mapper-enum'

type RawFrameRow = {
  windowEndAt: number | string
  windowStartAt: number | string
}

export class UsageHistorySampleDal extends BaseDal<UsageHistorySampleEntity> implements IUsageHistoryDal {
  constructor() {
    super({ entityClass: UsageHistorySampleEntity })
  }

  async findFrames(params: {
    trackerId: string
    windowKind: UsageWindowKindMapper
  }): Promise<Pick<UsageHistorySampleEntity, 'windowEndAt' | 'windowStartAt'>[]> {
    const { trackerId, windowKind } = params

    const rawRows = await this._repository
      .createQueryBuilder('sample')
      .select([])
      .distinct(true)
      .addSelect('sample.windowEndAt', 'windowEndAt')
      .addSelect('sample.windowStartAt', 'windowStartAt')
      .where('sample.trackerId = :trackerId AND sample.windowKind = :windowKind', { trackerId, windowKind })
      .orderBy('sample.windowEndAt', 'DESC')
      .getRawMany<RawFrameRow>()

    return rawRows.map((rawRow) => {
      return { windowEndAt: Number(rawRow.windowEndAt), windowStartAt: Number(rawRow.windowStartAt) }
    })
  }

  async findManyByFrame(params: {
    trackerId: string
    windowEndAt: number
    windowKind: UsageWindowKindMapper
    windowStartAt: number
  }): Promise<UsageHistorySampleEntity[]> {
    const { trackerId, windowEndAt, windowKind, windowStartAt } = params

    return await this._repository.find({
      order: { fetchedAt: 'ASC' },
      where: { trackerId, windowEndAt, windowKind, windowStartAt },
    })
  }

  async removeAll(): Promise<void> {
    await this._repository.clear()
  }

  async removeOlderThan(params: { fetchedAt: number }): Promise<void> {
    const { fetchedAt } = params

    await this._repository.delete({ fetchedAt: LessThan(fetchedAt) })
  }

  async saveMany(params: { partials: Partial<UsageHistorySampleEntity>[] }): Promise<void> {
    const { partials } = params
    const now = Date.now()
    const rows = partials.map((partial): QueryDeepPartialEntity<UsageHistorySampleEntity> => {
      return { ...partial, createdAt: now, updatedAt: now }
    })

    await this._repository
      .createQueryBuilder()
      .insert()
      .into(UsageHistorySampleEntity)
      .values(rows)
      .orIgnore()
      .execute()
  }
}
