import { Column, Entity, Index, Unique } from 'typeorm'

import { TableNameMapper } from '#src/main/dal/typeorm/table-name-mapper-enum'
import { BaseEntity } from '#src/main/lib/typeorm/base/entity'
import { typeormService } from '#src/main/lib/typeorm/service'
import { UsageWindowKindMapper } from '#src/shared/business/enum/usage-window-kind-mapper-enum'

@Entity(TableNameMapper.USAGE_HISTORY_SAMPLE)
@Index(['fetchedAt'])
@Index(['trackerId', 'windowKind', 'windowEndAt'])
@Unique(['fetchedAt', 'trackerId', 'windowKind'])
export class UsageHistorySampleEntity extends BaseEntity {
  @Column({ name: 'fetched_at', ...typeormService.timestampColumnOptions })
  fetchedAt!: number

  @Column({ name: 'total_amount', nullable: true, type: 'integer' })
  totalAmount!: number | null

  @Column({ name: 'tracker_id', type: 'varchar' })
  trackerId!: string

  @Column({ name: 'used_amount', nullable: true, type: 'integer' })
  usedAmount!: number | null

  @Column({ name: 'used_percent', type: 'float' })
  usedPercent!: number

  @Column({ enum: UsageWindowKindMapper, name: 'window_kind', type: 'simple-enum' })
  windowKind!: UsageWindowKindMapper

  @Column({ name: 'window_start_at', ...typeormService.timestampColumnOptions })
  windowStartAt!: number

  @Column({ name: 'window_end_at', ...typeormService.timestampColumnOptions })
  windowEndAt!: number
}
