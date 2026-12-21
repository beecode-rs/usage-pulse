import type { ProviderIdMapper } from '#src/shared/business/enum/provider-id-mapper-enum'
import type { RemoteServerConnectionStatus } from '#src/shared/business/enum/remote-server-connection-status-enum'
import type { UsageActivityStatus } from '#src/shared/business/enum/usage-activity-status-enum'
import type { SettingsModel } from '#src/shared/business/model/settings-model'

export type UsageWindow = {
  label: string
  resetAt?: number
  totalAmount?: number
  usedAmount?: number
  usedPercent: number
  windowMs?: number
}

export type ProviderSnapshot = {
  errorMessage?: string
  fetchedAt?: number
  isAutoRefreshPaused?: boolean
  isRefreshing?: boolean
  isTriggering?: boolean
  nextRefreshAt?: number
  providerId: ProviderIdMapper
  refreshIntervalMs?: number
  remoteServerId?: string
  remoteServerName?: string
  status: UsageActivityStatus
  trackerId: string
  trackerName: string
  triggerErrorMessage?: string
  usage?: UsageWindow[]
}

export type RemoteServerStatus = {
  errorMessage?: string
  id: string
  name: string
  providersCount: number
  status: RemoteServerConnectionStatus
}

export type UsageSnapshot = {
  providers: ProviderSnapshot[]
  remoteServers?: RemoteServerStatus[]
}

export type UsageUpdateListener = (snapshot: UsageSnapshot) => void

export type SettingsUpdateListener = (settings: SettingsModel) => void
