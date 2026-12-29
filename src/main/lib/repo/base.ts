export interface IBaseDal<Entity> {
  edit(params: { changes: Partial<Entity>; id: string }): Promise<Entity | undefined>
  findMany(params: { where: Partial<Entity> }): Promise<Entity[]>
  findOneById(params: { id: string }): Promise<Entity | undefined>
  removeById(params: { id: string }): Promise<boolean>
  save(params: { partial: Partial<Entity> }): Promise<Entity>
}

export abstract class BaseRepo<Entity, Model> {
  protected readonly _dal: IBaseDal<Entity>

  constructor(params: { dal: IBaseDal<Entity> }) {
    const { dal } = params

    this._dal = dal
  }

  async create(params: { model: Partial<Model> }): Promise<Model> {
    const { model } = params

    const entity = await this._dal.save({ partial: this._toEntity(model) })

    return this._toModel(entity)
  }

  async edit(params: { changes: Partial<Model>; id: string }): Promise<Model | undefined> {
    const { changes, id } = params

    const entity = await this._dal.edit({ changes: this._toEntity(changes), id })
    if (entity === undefined) {
      return undefined
    }

    return this._toModel(entity)
  }

  async findMany(params: { filter: Partial<Model> }): Promise<Model[]> {
    const { filter } = params

    const entities = await this._dal.findMany({ where: this._toEntity(filter) })

    return entities.map((entity) => {
      return this._toModel(entity)
    })
  }

  async findOneById(params: { id: string }): Promise<Model | undefined> {
    const { id } = params

    const entity = await this._dal.findOneById({ id })
    if (entity === undefined) {
      return undefined
    }

    return this._toModel(entity)
  }

  async remove(params: { id: string }): Promise<boolean> {
    const { id } = params

    return await this._dal.removeById({ id })
  }

  protected abstract _toEntity(model: Partial<Model>): Partial<Entity>

  protected abstract _toModel(entity: Entity): Model
}
