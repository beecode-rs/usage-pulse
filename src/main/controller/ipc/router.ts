import { ipcMain } from 'electron'

import { ipcMobile } from '#src/main/controller/ipc/mobile'
import { ipcOs } from '#src/main/controller/ipc/os'
import { ipcRemoteServer } from '#src/main/controller/ipc/remote-server'
import { ipcScheduling } from '#src/main/controller/ipc/scheduling'
import { ipcSessions } from '#src/main/controller/ipc/sessions'
import { ipcSettings } from '#src/main/controller/ipc/settings'
import { ipcTrigger } from '#src/main/controller/ipc/trigger'
import { ipcUpdate } from '#src/main/controller/ipc/update'
import { ipcUsage } from '#src/main/controller/ipc/usage'
import { ipcWindow } from '#src/main/controller/ipc/window'
import { IpcChannelMapper } from '#src/shared/business/enum/ipc-channel-mapper-enum'

export const ipcRouter = {
  register(): void {
    // mobile
    ipcMain.handle(IpcChannelMapper.MOBILE_GET_DEVICES, ipcMobile.getConnectedDevices)

    // os
    ipcMain.handle(IpcChannelMapper.OS_GET_PLATFORM, ipcOs.getPlatform)

    // remote server
    ipcMain.handle(IpcChannelMapper.REMOTE_SERVER_TEST, ipcRemoteServer.test)

    // scheduling
    ipcMain.handle(IpcChannelMapper.SCHEDULING_GET_INFO, ipcScheduling.getInfo)
    ipcMain.handle(IpcChannelMapper.SCHEDULING_SET_ENABLED, ipcScheduling.setEnabled)

    // sessions
    ipcMain.handle(IpcChannelMapper.SESSIONS_FOCUS, ipcSessions.focus)
    ipcMain.handle(IpcChannelMapper.SESSIONS_GET_FOCUS_SUPPORT, ipcSessions.isFocusSupported)
    ipcMain.handle(IpcChannelMapper.SESSIONS_GET_SNAPSHOT, ipcSessions.getSnapshot)
    ipcMain.handle(IpcChannelMapper.SESSIONS_INSTALL_FOCUS_TOOL, ipcSessions.installFocusTool)
    ipcMain.handle(IpcChannelMapper.SESSIONS_INTERRUPT, ipcSessions.interrupt)
    ipcMain.handle(IpcChannelMapper.SESSIONS_LIST, ipcSessions.list)
    ipcMain.handle(IpcChannelMapper.SESSIONS_TEST_SSH_HOST, ipcSessions.testSshHost)

    // settings
    ipcMain.handle(IpcChannelMapper.SETTINGS_GET, ipcSettings.get)
    ipcMain.handle(IpcChannelMapper.SETTINGS_SAVE, ipcSettings.save)

    // trigger
    ipcMain.handle(IpcChannelMapper.TRIGGER_CLEAR_RUN_LOGS, ipcTrigger.clearRunLogs)
    ipcMain.handle(IpcChannelMapper.TRIGGER_GET_RUN_LOGS, ipcTrigger.getRunLogs)
    ipcMain.handle(IpcChannelMapper.TRIGGER_OS_INSPECT, ipcTrigger.inspectRegistrations)
    ipcMain.handle(IpcChannelMapper.TRIGGER_SET_ENABLED, ipcTrigger.setEnabled)

    // update
    ipcMain.handle(IpcChannelMapper.UPDATE_CHECK, ipcUpdate.check)
    ipcMain.handle(IpcChannelMapper.UPDATE_DOWNLOAD, ipcUpdate.download)
    ipcMain.handle(IpcChannelMapper.UPDATE_GET_STATUS, ipcUpdate.getStatus)
    ipcMain.on(IpcChannelMapper.UPDATE_OPEN_RELEASE, ipcUpdate.openRelease)
    ipcMain.handle(IpcChannelMapper.UPDATE_RESTART, ipcUpdate.restart)

    // usage
    ipcMain.handle(IpcChannelMapper.USAGE_CLEAR_HISTORY, ipcUsage.clearHistory)
    ipcMain.handle(IpcChannelMapper.USAGE_GET_HISTORY, ipcUsage.getHistory)
    ipcMain.handle(IpcChannelMapper.USAGE_GET_SNAPSHOT, ipcUsage.getSnapshot)
    ipcMain.handle(IpcChannelMapper.USAGE_REFRESH, ipcUsage.refresh)
    ipcMain.handle(IpcChannelMapper.USAGE_REFRESH_TRACKER, ipcUsage.refreshTracker)
    ipcMain.handle(IpcChannelMapper.USAGE_SET_TRACKER_PAUSED, ipcUsage.setTrackerPaused)
    ipcMain.handle(IpcChannelMapper.USAGE_TRIGGER_TRACKER, ipcUsage.triggerTracker)

    // window
    ipcMain.handle(IpcChannelMapper.WINDOW_SET_RENDERER_VISIBILITY, ipcWindow.setRendererVisibility)
  },

  unregister(): void {
    // mobile
    ipcMain.removeHandler(IpcChannelMapper.MOBILE_GET_DEVICES)

    // os
    ipcMain.removeHandler(IpcChannelMapper.OS_GET_PLATFORM)

    // remote server
    ipcMain.removeHandler(IpcChannelMapper.REMOTE_SERVER_TEST)

    // scheduling
    ipcMain.removeHandler(IpcChannelMapper.SCHEDULING_GET_INFO)
    ipcMain.removeHandler(IpcChannelMapper.SCHEDULING_SET_ENABLED)

    // sessions
    ipcMain.removeHandler(IpcChannelMapper.SESSIONS_FOCUS)
    ipcMain.removeHandler(IpcChannelMapper.SESSIONS_GET_FOCUS_SUPPORT)
    ipcMain.removeHandler(IpcChannelMapper.SESSIONS_GET_SNAPSHOT)
    ipcMain.removeHandler(IpcChannelMapper.SESSIONS_INSTALL_FOCUS_TOOL)
    ipcMain.removeHandler(IpcChannelMapper.SESSIONS_INTERRUPT)
    ipcMain.removeHandler(IpcChannelMapper.SESSIONS_LIST)
    ipcMain.removeHandler(IpcChannelMapper.SESSIONS_TEST_SSH_HOST)

    // settings
    ipcMain.removeHandler(IpcChannelMapper.SETTINGS_GET)
    ipcMain.removeHandler(IpcChannelMapper.SETTINGS_SAVE)

    // trigger
    ipcMain.removeHandler(IpcChannelMapper.TRIGGER_CLEAR_RUN_LOGS)
    ipcMain.removeHandler(IpcChannelMapper.TRIGGER_GET_RUN_LOGS)
    ipcMain.removeHandler(IpcChannelMapper.TRIGGER_OS_INSPECT)
    ipcMain.removeHandler(IpcChannelMapper.TRIGGER_SET_ENABLED)

    // update
    ipcMain.removeHandler(IpcChannelMapper.UPDATE_CHECK)
    ipcMain.removeHandler(IpcChannelMapper.UPDATE_DOWNLOAD)
    ipcMain.removeHandler(IpcChannelMapper.UPDATE_GET_STATUS)
    ipcMain.removeListener(IpcChannelMapper.UPDATE_OPEN_RELEASE, ipcUpdate.openRelease)
    ipcMain.removeHandler(IpcChannelMapper.UPDATE_RESTART)

    // usage
    ipcMain.removeHandler(IpcChannelMapper.USAGE_CLEAR_HISTORY)
    ipcMain.removeHandler(IpcChannelMapper.USAGE_GET_HISTORY)
    ipcMain.removeHandler(IpcChannelMapper.USAGE_GET_SNAPSHOT)
    ipcMain.removeHandler(IpcChannelMapper.USAGE_REFRESH)
    ipcMain.removeHandler(IpcChannelMapper.USAGE_REFRESH_TRACKER)
    ipcMain.removeHandler(IpcChannelMapper.USAGE_SET_TRACKER_PAUSED)
    ipcMain.removeHandler(IpcChannelMapper.USAGE_TRIGGER_TRACKER)

    // window
    ipcMain.removeHandler(IpcChannelMapper.WINDOW_SET_RENDERER_VISIBILITY)
  },
}
