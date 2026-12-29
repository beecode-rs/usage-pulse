import { LifeCycle } from '@beecode/msh-app-boot'
import { app } from 'electron'
import { join } from 'node:path'

import { entityList } from '#src/main/dal/typeorm/entity/entity-list'
import { dataSourceSingleton } from '#src/main/lib/typeorm/data-source/singleton'
import { constant } from '#src/main/util/constant'
import { errorUtil } from '#src/shared/util/error-util'

export class DatabaseLifeCycle extends LifeCycle<void> {
  constructor() {
    super({ name: 'database' })
  }

  protected async _createFn(): Promise<void> {
    const dataSource = dataSourceSingleton().setup({
      database: join(app.getPath('userData'), constant.usageHistory.databaseFileName),
      entities: entityList,
    })

    try {
      await dataSource.initialize()
    } catch (error) {
      // eslint-disable-next-line no-console -- repo has no logger util yet
      console.error('Usage history database is unavailable', errorUtil.resolveMessage(error))
    }
  }

  protected async _destroyFn(): Promise<void> {
    const dataSource = dataSourceSingleton().get()

    if (!dataSource.isInitialized) {
      return
    }

    await dataSource.destroy()
  }
}
