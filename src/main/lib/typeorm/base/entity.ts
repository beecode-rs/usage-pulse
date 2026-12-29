import { Column, PrimaryGeneratedColumn } from 'typeorm'

import { typeormService } from '#src/main/lib/typeorm/service'

export abstract class BaseEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string

  @Column({ name: 'created_at', ...typeormService.timestampColumnOptions })
  createdAt!: number

  @Column({ name: 'updated_at', ...typeormService.timestampColumnOptions })
  updatedAt!: number
}
