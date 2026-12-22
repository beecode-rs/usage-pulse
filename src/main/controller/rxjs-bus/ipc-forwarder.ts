import { AppEventType } from '#src/main/business/enum/app-event-type-enum'
import { appEventBusSingleton } from '#src/main/business/service/app-event-bus-singleton'
import { usageDashboardService } from '#src/main/business/service/usage-dashboard-service'
import { appWindowStoreSingleton } from '#src/main/lib/app-window-store-singleton'
import { IpcChannelMapper } from '#src/shared/business/enum/ipc-channel-mapper-enum'

export const rxjsBusIpcForwarder = {
  register: (): { unsubscribe: () => void }[] => {
    return [
      appEventBusSingleton().subscribe({
        listener: (devices) => {
          appWindowStoreSingleton().sendToRenderer({
            channel: IpcChannelMapper.MOBILE_DEVICES_UPDATE,
            payload: devices,
          })
        },
        type: AppEventType.MOBILE_DEVICES_CHANGED,
      }),
      appEventBusSingleton().subscribe({
        listener: (snapshot) => {
          appWindowStoreSingleton().sendToRenderer({ channel: IpcChannelMapper.SESSIONS_UPDATE, payload: snapshot })
        },
        type: AppEventType.SESSIONS_SNAPSHOT,
      }),
      appEventBusSingleton().subscribe({
        listener: (update) => {
          appWindowStoreSingleton().sendToRenderer({
            channel: IpcChannelMapper.SESSIONS_FETCHED_UPDATE,
            payload: update,
          })
        },
        type: AppEventType.SESSIONS_FETCHED,
      }),
      appEventBusSingleton().subscribe({
        listener: (settings) => {
          appWindowStoreSingleton().sendToRenderer({ channel: IpcChannelMapper.SETTINGS_UPDATE, payload: settings })
        },
        type: AppEventType.SETTINGS_SAVED,
      }),
      appEventBusSingleton().subscribe({
        listener: (progress) => {
          appWindowStoreSingleton().sendToRenderer({
            channel: IpcChannelMapper.UPDATE_DOWNLOAD_STATUS,
            payload: progress,
          })
        },
        type: AppEventType.UPDATE_DOWNLOAD_STATUS,
      }),
      appEventBusSingleton().subscribe({
        listener: (status) => {
          appWindowStoreSingleton().sendToRenderer({ channel: IpcChannelMapper.UPDATE_STATUS, payload: status })
        },
        type: AppEventType.UPDATE_STATUS,
      }),
      appEventBusSingleton().subscribe({
        listener: () => {
          appWindowStoreSingleton().sendToRenderer({
            channel: IpcChannelMapper.USAGE_UPDATE,
            payload: usageDashboardService.getSnapshot(),
          })
        },
        type: AppEventType.USAGE_SNAPSHOT,
      }),
      appEventBusSingleton().subscribe({
        listener: () => {
          appWindowStoreSingleton().sendToRenderer({
            channel: IpcChannelMapper.USAGE_UPDATE,
            payload: usageDashboardService.getSnapshot(),
          })
        },
        type: AppEventType.REMOTE_USAGE_SNAPSHOT,
      }),
    ]
  },
}
