// Tests for the TypeORM data source holder on a real temporary directory with sql.js.
// Every step goes through dataSourceSingleton(), because the repository reaches the data
// source through that singleton: a holder built with `new` would not be seen by it. The
// tests pin the four behaviours the holder owns: a corrupt database file is set aside and
// the data source opens empty; a written database is read back by a new setup; the save
// leaves no temporary file behind; and get() before setup throws.

import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { entityList } from '#src/main/dal/typeorm/entity/entity-list'
import { usageHistoryRepoSingleton } from '#src/main/business/repo/usage-history-repo-singleton'
import { _TypeormDataSourceHolder, dataSourceSingleton } from '#src/main/lib/typeorm/data-source/singleton'
import { UsageWindowKindMapper } from '#src/shared/business/enum/usage-window-kind-mapper-enum'

const databaseFolder = mkdtempSync(join(tmpdir(), 'usage-pulse-data-source-'))
const database = join(databaseFolder, 'data-source.sqlite')

const trackerId = 'tracker-1'
const windowKind = UsageWindowKindMapper.FIVE_HOUR_WINDOW
const windowStartAt = 1_000_000
const windowEndAt = 19_000_000

const setupDataSource = async (): Promise<void> => {
  await dataSourceSingleton().setup({ database, entities: entityList }).initialize()
}

describe('TypeORM data source holder', () => {
  afterAll(() => {
    dataSourceSingleton()
      .get()
      .destroy()
      .catch(() => undefined)
  })

  beforeAll(() => {
    writeFileSync(database, 'not a database', 'utf8')
  })

  it('renames a corrupt database file and opens empty', async () => {
    const dataSource = dataSourceSingleton().setup({ database, entities: entityList })

    // The rename happens inside setup(); initialize() then writes a fresh database there.
    expect(existsSync(database)).toBe(false)
    expect(readdirSync(databaseFolder).filter((name) => name.includes('.corrupt-'))).toHaveLength(1)

    await dataSource.initialize()

    await expect(usageHistoryRepoSingleton().findFrames({ trackerId, windowKind })).resolves.toEqual([])
  })

  it('writes the database, which a new holder setup reads back', async () => {
    await usageHistoryRepoSingleton().createMany({
      models: [
        {
          fetchedAt: 500_000,
          trackerId,
          usedPercent: 40,
          windowEndAt,
          windowKind,
          windowStartAt,
        },
      ],
    })

    expect(existsSync(database)).toBe(true)

    await dataSourceSingleton().get().destroy()
    await setupDataSource()

    const samples = await usageHistoryRepoSingleton().findManyByFrame({
      trackerId,
      windowEndAt,
      windowKind,
      windowStartAt,
    })

    expect(samples).toEqual([
      {
        fetchedAt: 500_000,
        trackerId,
        usedPercent: 40,
        windowEndAt,
        windowKind,
        windowStartAt,
      },
    ])
  })

  it('leaves no temporary file behind after a save', () => {
    const keptNames = readdirSync(databaseFolder).filter((name) => !name.includes('.corrupt-'))
    expect(keptNames).toEqual(['data-source.sqlite'])
  })

  it('throws when get() is called before setup', () => {
    expect(() => new _TypeormDataSourceHolder().get()).toThrow('TypeORM data source is used before setup')
  })
})
