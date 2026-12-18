import type { ProviderIdMapper } from '#src/shared/business/enum/provider-id-mapper-enum'

export type ProviderCatalogEntry = {
  defaultOffHoursRefreshIntervalMs: number
  defaultWorkHoursRefreshIntervalMs: number
  description: string
  id: ProviderIdMapper
  name: string
}
