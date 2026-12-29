import {
  type DeepPartial,
  type EntityTarget,
  type FindOptionsWhere,
  type ObjectLiteral,
  type Repository,
} from 'typeorm'

import { type BaseEntity } from '#src/main/lib/typeorm/base/entity'
import { typeormService } from '#src/main/lib/typeorm/service'

export class BaseDal<Entity extends BaseEntity & ObjectLiteral> {
  protected readonly _entityClass: EntityTarget<Entity>

  constructor(params: { entityClass: EntityTarget<Entity> }) {
    const { entityClass } = params

    this._entityClass = entityClass
  }

  protected get _repository(): Repository<Entity> {
    return typeormService.getRepository({ entityClass: this._entityClass })
  }

  async edit(params: { changes: Partial<Entity>; id: string }): Promise<Entity | undefined> {
    const { changes, id } = params

    const entity = await this.findOneById({ id })
    if (entity === undefined) {
      return undefined
    }

    const merged = this._repository.merge(entity, { ...changes, updatedAt: Date.now() } as DeepPartial<Entity>)

    return await this._repository.save(merged)
  }

  async findMany(params: { where: Partial<Entity> }): Promise<Entity[]> {
    const { where } = params

    return await this._repository.find({ where: where as FindOptionsWhere<Entity> })
  }

  async findOneById(params: { id: string }): Promise<Entity | undefined> {
    const { id } = params

    const entity = await this._repository.findOne({ where: { id } as FindOptionsWhere<Entity> })
    if (entity === null) {
      return undefined
    }

    return entity
  }

  async removeById(params: { id: string }): Promise<boolean> {
    const { id } = params

    const deleteResult = await this._repository.delete(id)

    return (deleteResult.affected ?? 0) > 0
  }

  async save(params: { partial: Partial<Entity> }): Promise<Entity> {
    const { partial } = params

    const now = Date.now()
    const entity = this._repository.create({ ...partial, createdAt: now, updatedAt: now } as DeepPartial<Entity>)

    return await this._repository.save(entity)
  }
}
