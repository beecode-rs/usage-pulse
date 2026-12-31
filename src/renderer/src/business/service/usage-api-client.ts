import type { OS } from '#src/shared/business/enum/os-enum'
import type { UsageWindowKindMapper } from '#src/shared/business/enum/usage-window-kind-mapper-enum'
import type { MobileConnectedDevice, MobileDevicesUpdateListener } from '#src/shared/business/model/mobile-api-model'
import type {
  ScheduleTriggerRegistrationHealth,
  ScheduleTriggerRunLogEntry,
  SchedulingInfo,
} from '#src/shared/business/model/schedule-trigger-model'
import type {
  SessionSnapshot,
  SessionsFetchedUpdateListener,
  SessionsUpdateListener,
} from '#src/shared/business/model/session-model'
import type { SettingsModel } from '#src/shared/business/model/settings-model'
import type { TrackerTriggerResult } from '#src/shared/business/model/tracker-trigger-model'
import type {
  UpdateDownloadProgressListener,
  UpdateDownloadResult,
  UpdateStatus,
  UpdateStatusListener,
} from '#src/shared/business/model/update-model'
import type { UsageHistoryGroupDetailModel } from '#src/shared/business/model/usage-history-model'
import type { SettingsUpdateListener, UsageSnapshot, UsageUpdateListener } from '#src/shared/business/model/usage-model'

export type UsageApiClient = {
  checkForUpdate: () => Promise<UpdateStatus>
  clearTriggerRunLogs: (params: { triggerId: string }) => Promise<void>
  clearUsageHistory: () => Promise<void>
  downloadUpdate: () => Promise<UpdateDownloadResult>
  focusSession: (params: { cwd: string; hostId?: string; name?: string; pid?: number }) => Promise<void>
  getHistory: (params: {
    groupIndex: number
    trackerId: string
    windowKind: UsageWindowKindMapper
  }) => Promise<UsageHistoryGroupDetailModel>
  getMobileDevices: () => Promise<MobileConnectedDevice[]>
  getPlatform: () => Promise<OS>
  getSessionsSnapshot: () => Promise<SessionSnapshot | undefined>
  getSettings: () => Promise<SettingsModel>
  getSchedulingInfo: () => Promise<SchedulingInfo>
  getSnapshot: () => Promise<UsageSnapshot>
  getTriggerRunLogs: (params: { triggerId: string }) => Promise<ScheduleTriggerRunLogEntry[]>
  getUpdateStatus: () => Promise<UpdateStatus>
  inspectTriggerRegistrations: () => Promise<ScheduleTriggerRegistrationHealth[]>
  installSessionFocusTool: () => Promise<void>
  interruptSession: (params: { hostId?: string; sessionId: string }) => Promise<void>
  isSessionFocusSupported: () => Promise<boolean>
  listSessions: () => Promise<SessionSnapshot>
  onMobileDevicesUpdate: (params: { onUpdate: MobileDevicesUpdateListener }) => () => void
  onSessionsFetchedUpdate: (params: { onUpdate: SessionsFetchedUpdateListener }) => () => void
  onSessionsUpdate: (params: { onUpdate: SessionsUpdateListener }) => () => void
  onSettingsUpdate: (params: { onUpdate: SettingsUpdateListener }) => () => void
  onUpdateDownloadStatus: (params: { onUpdate: UpdateDownloadProgressListener }) => () => void
  onUpdateStatus: (params: { onUpdate: UpdateStatusListener }) => () => void
  onUsageUpdate: (params: { onUpdate: UsageUpdateListener }) => () => void
  openRelease: () => void
  refreshNow: () => Promise<void>
  refreshTracker: (params: { trackerId: string }) => Promise<void>
  restartUpdate: () => Promise<void>
  saveSettings: (params: { settings: SettingsModel }) => Promise<SettingsModel>
  setSchedulingEnabled: (params: { isEnabled: boolean }) => Promise<SettingsModel>
  setTriggerEnabled: (params: { isEnabled: boolean; triggerId: string }) => Promise<SettingsModel>
  setTrackerPaused: (params: { isAutoRefreshPaused: boolean; trackerId: string }) => Promise<SettingsModel>
  setWindowRendererVisibility: (params: { isVisible: boolean }) => Promise<void>
  testRemoteServer: (params: { host: string; port: number; token: string }) => Promise<string>
  testSshHost: (params: { url: string }) => Promise<void>
  triggerTracker: (params: { trackerId: string }) => Promise<TrackerTriggerResult | undefined>
}
