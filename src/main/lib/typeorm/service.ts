import { type ColumnOptions, type EntityTarget, type ObjectLiteral, type Repository } from 'typeorm'

import { dataSourceSingleton } from '#src/main/lib/typeorm/data-source/singleton'

export const typeormService = {
  getRepository<Entity extends ObjectLiteral>(params: { entityClass: EntityTarget<Entity> }): Repository<Entity> {
    const { entityClass } = params

    return dataSourceSingleton().get().manager.getRepository(entityClass)
  },

  timestampColumnOptions: {
    transformer: {
      from: (value: null | undefined | number | string): null | undefined | number => {
        if (value === null || value === undefined) {
          return value
        }

        return Number(value)
      },
      to: (value: null | undefined | number): null | undefined | number => {
        return value
      },
    },
    type: 'bigint',
  } satisfies ColumnOptions,
}
