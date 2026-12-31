import { singletonPattern } from '@beecode/msh-util'

import type { UsageHistorySampleEntity } from '#src/main/dal/typeorm/entity/usage-history-sample-entity'
import { UsageHistorySampleDal } from '#src/main/dal/typeorm/usage-history-sample-dal'
import { BaseRepo, type IBaseDal } from '#src/main/lib/repo/base'
import { type UsageWindowKindMapper } from '#src/shared/business/enum/usage-window-kind-mapper-enum'
import {
  type UsageHistoryGroupModel,
  type UsageHistorySampleModel,
} from '#src/shared/business/model/usage-history-model'

export type UsageHistoryStoredSampleModel = UsageHistorySampleModel & { trackerId: string }

export interface IUsageHistoryDal extends IBaseDal<UsageHistorySampleEntity> {
  findFrames(params: {
    trackerId: string
    windowKind: UsageWindowKindMapper
  }): Promise<Pick<UsageHistorySampleEntity, 'windowEndAt' | 'windowStartAt'>[]>
  findManyByFrame(params: {
    trackerId: string
    windowEndAt: number
    windowKind: UsageWindowKindMapper
    windowStartAt: number
  }): Promise<UsageHistorySampleEntity[]>
  removeAll(): Promise<void>
  removeOlderThan(params: { fetchedAt: number }): Promise<void>
  saveMany(params: { partials: Partial<UsageHistorySampleEntity>[] }): Promise<void>
}

export class _UsageHistoryRepo extends BaseRepo<UsageHistorySampleEntity, UsageHistoryStoredSampleModel> {
  constructor(protected override readonly _dal: IUsageHistoryDal = new UsageHistorySampleDal()) {
    super({ dal: _dal })
  }

  async createMany(params: { models: Partial<UsageHistoryStoredSampleModel>[] }): Promise<void> {
    const { models } = params

    await this._dal.saveMany({ partials: models.map((model) => this._toEntity(model)) })
  }

  async findFrames(params: {
    trackerId: string
    windowKind: UsageWindowKindMapper
  }): Promise<UsageHistoryGroupModel[]> {
    return await this._dal.findFrames(params)
  }

  async findManyByFrame(params: {
    trackerId: string
    windowEndAt: number
    windowKind: UsageWindowKindMapper
    windowStartAt: number
  }): Promise<UsageHistorySampleModel[]> {
    const entities = await this._dal.findManyByFrame(params)

    return entities.map((entity) => this._toModel(entity))
  }

  async removeAll(): Promise<void> {
    await this._dal.removeAll()
  }

  async removeOlderThan(params: { fetchedAt: number }): Promise<void> {
    await this._dal.removeOlderThan(params)
  }

  protected _toEntity(model: Partial<UsageHistoryStoredSampleModel>): Partial<UsageHistorySampleEntity> {
    const entity: Partial<UsageHistorySampleEntity> = {}

    if (model.fetchedAt !== undefined) {
      entity.fetchedAt = model.fetchedAt
    }
    if (model.totalAmount !== undefined) {
      entity.totalAmount = model.totalAmount
    }
    if (model.trackerId !== undefined) {
      entity.trackerId = model.trackerId
    }
    if (model.usedAmount !== undefined) {
      entity.usedAmount = model.usedAmount
    }
    if (model.usedPercent !== undefined) {
      entity.usedPercent = model.usedPercent
    }
    if (model.windowEndAt !== undefined) {
      entity.windowEndAt = model.windowEndAt
    }
    if (model.windowKind !== undefined) {
      entity.windowKind = model.windowKind
    }
    if (model.windowStartAt !== undefined) {
      entity.windowStartAt = model.windowStartAt
    }

    return entity
  }

  protected _toModel(entity: UsageHistorySampleEntity): UsageHistoryStoredSampleModel {
    return {
      fetchedAt: entity.fetchedAt,
      totalAmount: entity.totalAmount ?? undefined,
      trackerId: entity.trackerId,
      usedAmount: entity.usedAmount ?? undefined,
      usedPercent: entity.usedPercent,
      windowEndAt: entity.windowEndAt,
      windowKind: entity.windowKind,
      windowStartAt: entity.windowStartAt,
    }
  }
}

export const usageHistoryRepoSingleton = singletonPattern((): _UsageHistoryRepo => {
  return new _UsageHistoryRepo()
})
