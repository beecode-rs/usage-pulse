import { contextBridge, ipcRenderer } from 'electron'

import type { UsageApiClient } from '#src/renderer/src/business/service/usage-api-client'
import { IpcChannelMapper } from '#src/shared/business/enum/ipc-channel-mapper-enum'
import type { OS } from '#src/shared/business/enum/os-enum'
import type { UsageWindowKindMapper } from '#src/shared/business/enum/usage-window-kind-mapper-enum'
import {
  type MobileConnectedDevice,
  type MobileDevicesUpdateListener,
} from '#src/shared/business/model/mobile-api-model'
import {
  type ScheduleTriggerRegistrationHealth,
  type ScheduleTriggerRunLogEntry,
  type SchedulingInfo,
} from '#src/shared/business/model/schedule-trigger-model'
import {
  type SessionSnapshot,
  type SessionsFetchedUpdate,
  type SessionsFetchedUpdateListener,
  type SessionsUpdateListener,
} from '#src/shared/business/model/session-model'
import { type SettingsModel } from '#src/shared/business/model/settings-model'
import { type TrackerTriggerResult } from '#src/shared/business/model/tracker-trigger-model'
import {
  type UpdateDownloadProgress,
  type UpdateDownloadProgressListener,
  type UpdateDownloadResult,
  type UpdateStatus,
  type UpdateStatusListener,
} from '#src/shared/business/model/update-model'
import { type UsageHistoryGroupDetailModel } from '#src/shared/business/model/usage-history-model'
import {
  type SettingsUpdateListener,
  type UsageSnapshot,
  type UsageUpdateListener,
} from '#src/shared/business/model/usage-model'

const usageApi: UsageApiClient = {
  checkForUpdate: (): Promise<UpdateStatus> => {
    return ipcRenderer.invoke(IpcChannelMapper.UPDATE_CHECK)
  },
  clearTriggerRunLogs: (params: { triggerId: string }): Promise<void> => {
    return ipcRenderer.invoke(IpcChannelMapper.TRIGGER_CLEAR_RUN_LOGS, params)
  },
  clearUsageHistory: (): Promise<void> => {
    return ipcRenderer.invoke(IpcChannelMapper.USAGE_CLEAR_HISTORY)
  },
  downloadUpdate: (): Promise<UpdateDownloadResult> => {
    return ipcRenderer.invoke(IpcChannelMapper.UPDATE_DOWNLOAD)
  },
  focusSession: (params: { cwd: string; hostId?: string; name?: string; pid?: number }): Promise<void> => {
    return ipcRenderer.invoke(IpcChannelMapper.SESSIONS_FOCUS, params)
  },
  getHistory: (params: {
    groupIndex: number
    trackerId: string
    windowKind: UsageWindowKindMapper
  }): Promise<UsageHistoryGroupDetailModel> => {
    return ipcRenderer.invoke(IpcChannelMapper.USAGE_GET_HISTORY, params)
  },
  getMobileDevices: (): Promise<MobileConnectedDevice[]> => {
    return ipcRenderer.invoke(IpcChannelMapper.MOBILE_GET_DEVICES)
  },
  getPlatform: (): Promise<OS> => {
    return ipcRenderer.invoke(IpcChannelMapper.OS_GET_PLATFORM)
  },
  getSchedulingInfo: (): Promise<SchedulingInfo> => {
    return ipcRenderer.invoke(IpcChannelMapper.SCHEDULING_GET_INFO)
  },
  getSessionsSnapshot: (): Promise<SessionSnapshot | undefined> => {
    return ipcRenderer.invoke(IpcChannelMapper.SESSIONS_GET_SNAPSHOT)
  },
  getSettings: (): Promise<SettingsModel> => {
    return ipcRenderer.invoke(IpcChannelMapper.SETTINGS_GET)
  },
  getSnapshot: (): Promise<UsageSnapshot> => {
    return ipcRenderer.invoke(IpcChannelMapper.USAGE_GET_SNAPSHOT)
  },
  getTriggerRunLogs: (params: { triggerId: string }): Promise<ScheduleTriggerRunLogEntry[]> => {
    return ipcRenderer.invoke(IpcChannelMapper.TRIGGER_GET_RUN_LOGS, params)
  },
  getUpdateStatus: (): Promise<UpdateStatus> => {
    return ipcRenderer.invoke(IpcChannelMapper.UPDATE_GET_STATUS)
  },
  inspectTriggerRegistrations: (): Promise<ScheduleTriggerRegistrationHealth[]> => {
    return ipcRenderer.invoke(IpcChannelMapper.TRIGGER_OS_INSPECT)
  },
  installSessionFocusTool: (): Promise<void> => {
    return ipcRenderer.invoke(IpcChannelMapper.SESSIONS_INSTALL_FOCUS_TOOL)
  },
  interruptSession: (params: { hostId?: string; sessionId: string }): Promise<void> => {
    return ipcRenderer.invoke(IpcChannelMapper.SESSIONS_INTERRUPT, params)
  },
  isSessionFocusSupported: (): Promise<boolean> => {
    return ipcRenderer.invoke(IpcChannelMapper.SESSIONS_GET_FOCUS_SUPPORT)
  },
  listSessions: (): Promise<SessionSnapshot> => {
    return ipcRenderer.invoke(IpcChannelMapper.SESSIONS_LIST)
  },
  onMobileDevicesUpdate: (params: { onUpdate: MobileDevicesUpdateListener }): (() => void) => {
    const { onUpdate } = params
    const mobileDevicesUpdateListener = (_event: Electron.IpcRendererEvent, devices: MobileConnectedDevice[]): void => {
      onUpdate(devices)
    }

    ipcRenderer.on(IpcChannelMapper.MOBILE_DEVICES_UPDATE, mobileDevicesUpdateListener)

    return () => {
      ipcRenderer.removeListener(IpcChannelMapper.MOBILE_DEVICES_UPDATE, mobileDevicesUpdateListener)
    }
  },
  onSessionsFetchedUpdate: (params: { onUpdate: SessionsFetchedUpdateListener }): (() => void) => {
    const { onUpdate } = params
    const sessionsFetchedUpdateListener = (_event: Electron.IpcRendererEvent, update: SessionsFetchedUpdate): void => {
      onUpdate(update)
    }

    ipcRenderer.on(IpcChannelMapper.SESSIONS_FETCHED_UPDATE, sessionsFetchedUpdateListener)

    return () => {
      ipcRenderer.removeListener(IpcChannelMapper.SESSIONS_FETCHED_UPDATE, sessionsFetchedUpdateListener)
    }
  },
  onSessionsUpdate: (params: { onUpdate: SessionsUpdateListener }): (() => void) => {
    const { onUpdate } = params
    const sessionsUpdateListener = (_event: Electron.IpcRendererEvent, snapshot: SessionSnapshot): void => {
      onUpdate(snapshot)
    }

    ipcRenderer.on(IpcChannelMapper.SESSIONS_UPDATE, sessionsUpdateListener)

    return () => {
      ipcRenderer.removeListener(IpcChannelMapper.SESSIONS_UPDATE, sessionsUpdateListener)
    }
  },
  onSettingsUpdate: (params: { onUpdate: SettingsUpdateListener }): (() => void) => {
    const { onUpdate } = params
    const settingsUpdateListener = (_event: Electron.IpcRendererEvent, settings: SettingsModel): void => {
      onUpdate(settings)
    }

    ipcRenderer.on(IpcChannelMapper.SETTINGS_UPDATE, settingsUpdateListener)

    return () => {
      ipcRenderer.removeListener(IpcChannelMapper.SETTINGS_UPDATE, settingsUpdateListener)
    }
  },
  onUpdateDownloadStatus: (params: { onUpdate: UpdateDownloadProgressListener }): (() => void) => {
    const { onUpdate } = params
    const updateDownloadStatusListener = (
      _event: Electron.IpcRendererEvent,
      progress: UpdateDownloadProgress,
    ): void => {
      onUpdate(progress)
    }

    ipcRenderer.on(IpcChannelMapper.UPDATE_DOWNLOAD_STATUS, updateDownloadStatusListener)

    return () => {
      ipcRenderer.removeListener(IpcChannelMapper.UPDATE_DOWNLOAD_STATUS, updateDownloadStatusListener)
    }
  },
  onUpdateStatus: (params: { onUpdate: UpdateStatusListener }): (() => void) => {
    const { onUpdate } = params
    const updateStatusListener = (_event: Electron.IpcRendererEvent, status: UpdateStatus): void => {
      onUpdate(status)
    }

    ipcRenderer.on(IpcChannelMapper.UPDATE_STATUS, updateStatusListener)

    return () => {
      ipcRenderer.removeListener(IpcChannelMapper.UPDATE_STATUS, updateStatusListener)
    }
  },
  onUsageUpdate: (params: { onUpdate: UsageUpdateListener }): (() => void) => {
    const { onUpdate } = params
    const usageUpdateListener = (_event: Electron.IpcRendererEvent, snapshot: UsageSnapshot): void => {
      onUpdate(snapshot)
    }

    ipcRenderer.on(IpcChannelMapper.USAGE_UPDATE, usageUpdateListener)

    return () => {
      ipcRenderer.removeListener(IpcChannelMapper.USAGE_UPDATE, usageUpdateListener)
    }
  },
  openRelease: (): void => {
    ipcRenderer.send(IpcChannelMapper.UPDATE_OPEN_RELEASE)
  },
  refreshNow: (): Promise<void> => {
    return ipcRenderer.invoke(IpcChannelMapper.USAGE_REFRESH)
  },
  refreshTracker: (params: { trackerId: string }): Promise<void> => {
    return ipcRenderer.invoke(IpcChannelMapper.USAGE_REFRESH_TRACKER, params)
  },
  restartUpdate: (): Promise<void> => {
    return ipcRenderer.invoke(IpcChannelMapper.UPDATE_RESTART)
  },
  saveSettings: (params: { settings: SettingsModel }): Promise<SettingsModel> => {
    const { settings } = params

    return ipcRenderer.invoke(IpcChannelMapper.SETTINGS_SAVE, { settings })
  },
  setSchedulingEnabled: (params: { isEnabled: boolean }): Promise<SettingsModel> => {
    return ipcRenderer.invoke(IpcChannelMapper.SCHEDULING_SET_ENABLED, params)
  },
  setTrackerPaused: (params: { isAutoRefreshPaused: boolean; trackerId: string }): Promise<SettingsModel> => {
    return ipcRenderer.invoke(IpcChannelMapper.USAGE_SET_TRACKER_PAUSED, params)
  },
  setTriggerEnabled: (params: { isEnabled: boolean; triggerId: string }): Promise<SettingsModel> => {
    return ipcRenderer.invoke(IpcChannelMapper.TRIGGER_SET_ENABLED, params)
  },
  setWindowRendererVisibility: (params: { isVisible: boolean }): Promise<void> => {
    return ipcRenderer.invoke(IpcChannelMapper.WINDOW_SET_RENDERER_VISIBILITY, params)
  },
  testRemoteServer: (params: { host: string; port: number; token: string }): Promise<string> => {
    return ipcRenderer.invoke(IpcChannelMapper.REMOTE_SERVER_TEST, params)
  },
  testSshHost: (params: { url: string }): Promise<void> => {
    return ipcRenderer.invoke(IpcChannelMapper.SESSIONS_TEST_SSH_HOST, params)
  },
  triggerTracker: (params: { trackerId: string }): Promise<TrackerTriggerResult | undefined> => {
    return ipcRenderer.invoke(IpcChannelMapper.USAGE_TRIGGER_TRACKER, params)
  },
}

contextBridge.exposeInMainWorld('usageApi', usageApi)
