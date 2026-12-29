import { singletonPattern } from '@beecode/msh-util'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { DataSource, type EntitySchema } from 'typeorm'

export class _TypeormDataSourceHolder {
  protected _dataSource: DataSource | undefined

  get(): DataSource {
    if (this._dataSource === undefined) {
      throw new Error('TypeORM data source is used before setup')
    }

    return this._dataSource
  }

  setup(params: { database: string; entities: (new () => unknown)[] | EntitySchema[] }): DataSource {
    const { database, entities } = params

    this._dataSource = new DataSource({
      autoSave: true,
      autoSaveCallback: (databaseImage: Uint8Array) => this._saveDatabaseImage({ database, databaseImage }),
      database: this._resolveDatabaseImage({ database }),
      entities,
      synchronize: true,
      type: 'sqljs',
    })

    return this._dataSource
  }

  protected _hasSqliteHeader(params: { image: Buffer }): boolean {
    const { image } = params

    return image.subarray(0, 15).toString('latin1') === 'SQLite format 3'
  }

  protected _resolveDatabaseImage(params: { database: string }): Uint8Array | undefined {
    const { database } = params

    if (!existsSync(database)) {
      return undefined
    }

    const image = readFileSync(database)

    if (this._hasSqliteHeader({ image })) {
      return image
    }

    renameSync(database, `${database}.corrupt-${String(Date.now())}`)

    return undefined
  }

  protected _saveDatabaseImage(params: { database: string; databaseImage: Uint8Array }): Promise<void> {
    const { database, databaseImage } = params
    const temporaryDatabase = `${database}.tmp`

    writeFileSync(temporaryDatabase, databaseImage)
    renameSync(temporaryDatabase, database)

    return Promise.resolve()
  }
}

export const dataSourceSingleton = singletonPattern((): _TypeormDataSourceHolder => {
  return new _TypeormDataSourceHolder()
})
