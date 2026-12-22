import { LifeCycle } from '@beecode/msh-app-boot'
import { net, powerMonitor } from 'electron'

import { remoteUsageServiceSingleton } from '#src/main/business/service/remote-usage-service-singleton'
import { sessionsPollServiceSingleton } from '#src/main/business/service/sessions/poll-service-singleton'
import { sessionsSshServiceSingleton } from '#src/main/business/service/sessions/ssh-service-singleton'
import { usagePollServiceSingleton } from '#src/main/business/service/usage-poll-service-singleton'
import { constant } from '#src/main/util/constant'

export class PowerEventsLifeCycle extends LifeCycle<void> {
  protected _onlinePollTimeout: NodeJS.Timeout | undefined
  protected _onlineWaitStartedAt: number | undefined
  protected _resumeTimeout: NodeJS.Timeout | undefined
  protected _suspendGeneration = 0
  protected readonly _onLockScreen = (): void => {
    this._sessionsPollService.setScreenIsLocked({ isLocked: true })
    this._usagePollService.setScreenIsLocked({ isLocked: true })
  }

  protected readonly _onResume = (): void => {
    this._scheduleResumeAfterWake()
  }

  protected readonly _onSuspend = (): void => {
    this._suspendGeneration += 1
    this._sessionsPollService.handleSystemSuspend()
    this._usagePollService.handleSystemSuspend()
    this._cancelPendingResume()
  }

  protected readonly _onUnlockScreen = (): void => {
    this._sessionsPollService.setScreenIsLocked({ isLocked: false })
    this._usagePollService.setScreenIsLocked({ isLocked: false })
  }

  protected readonly _remoteUsageService = remoteUsageServiceSingleton()
  protected readonly _sessionsPollService = sessionsPollServiceSingleton()
  protected readonly _sessionsSshService = sessionsSshServiceSingleton()
  protected readonly _usagePollService = usagePollServiceSingleton()

  constructor() {
    super({ name: 'power events' })
  }

  protected _createFn(): Promise<void> {
    powerMonitor.on('lock-screen', this._onLockScreen)
    powerMonitor.on('resume', this._onResume)
    powerMonitor.on('suspend', this._onSuspend)
    powerMonitor.on('unlock-screen', this._onUnlockScreen)

    return Promise.resolve()
  }

  protected _destroyFn(): Promise<void> {
    this._suspendGeneration += 1
    powerMonitor.off('lock-screen', this._onLockScreen)
    powerMonitor.off('resume', this._onResume)
    powerMonitor.off('suspend', this._onSuspend)
    powerMonitor.off('unlock-screen', this._onUnlockScreen)
    this._cancelPendingResume()

    return Promise.resolve()
  }

  protected _scheduleResumeAfterWake(): void {
    this._cancelPendingResume()

    this._resumeTimeout = setTimeout(() => {
      this._resumeTimeout = undefined
      this._resumeWhenOnline()
    }, constant.systemPower.resumeDelayMs)
  }

  protected _cancelPendingResume(): void {
    if (this._resumeTimeout !== undefined) {
      clearTimeout(this._resumeTimeout)
      this._resumeTimeout = undefined
    }

    if (this._onlinePollTimeout !== undefined) {
      clearTimeout(this._onlinePollTimeout)
      this._onlinePollTimeout = undefined
    }
  }

  protected _resumeWhenOnline(): void {
    if (net.isOnline()) {
      void this._resumeAfterWake()

      return
    }

    this._onlineWaitStartedAt = Date.now()
    this._scheduleOnlinePoll()
  }

  protected _scheduleOnlinePoll(): void {
    this._onlinePollTimeout = setTimeout(() => {
      this._onlinePollTimeout = undefined
      this._onOnlinePollTimer()
    }, constant.systemPower.onlinePollIntervalMs)
  }

  protected _onOnlinePollTimer(): void {
    if (net.isOnline() || this._isOnlineWaitOver()) {
      void this._resumeAfterWake()

      return
    }

    this._scheduleOnlinePoll()
  }

  protected _isOnlineWaitOver(): boolean {
    const onlineWaitStartedAt = this._onlineWaitStartedAt

    if (onlineWaitStartedAt === undefined) {
      return true
    }

    return Date.now() - onlineWaitStartedAt >= constant.systemPower.maxOnlineWaitMs
  }

  protected async _resumeAfterWake(): Promise<void> {
    const suspendGeneration = this._suspendGeneration

    this._reconnectRemoteUsageService()
    this._usagePollService.handleSystemResume()
    await this._sessionsSshService.closeControlMasters()
    if (suspendGeneration !== this._suspendGeneration) {
      return
    }

    this._sessionsPollService.handleSystemResume()
  }

  protected _reconnectRemoteUsageService(): void {
    try {
      this._remoteUsageService.reconnect()
    } catch {
      return
    }
  }
}
