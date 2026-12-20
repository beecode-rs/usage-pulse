import type { ProviderIdMapper } from '#src/shared/business/enum/provider-id-mapper-enum'
import type { TrackerConfig } from '#src/shared/business/model/settings-model'
import type { TrackerTriggerResult } from '#src/shared/business/model/tracker-trigger-model'
import type { UsageWindow } from '#src/shared/business/model/usage-model'

export interface UsageProvider {
  fetchUsage: (params: { accessToken: string }) => Promise<UsageWindow[]>
  getProviderId: () => ProviderIdMapper
  triggerWindow: (params: { tracker: TrackerConfig }) => Promise<TrackerTriggerResult>
}
