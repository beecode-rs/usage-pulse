import { singletonPattern } from '@beecode/msh-util'

import { rxjsBusIpcForwarder } from '#src/main/controller/rxjs-bus/ipc-forwarder'
import { rxjsBusUsageHistoryRecorder } from '#src/main/controller/rxjs-bus/usage-history-recorder'

export class _RxjsBusRouter {
  protected readonly _subscriptions: { unsubscribe: () => void }[] = []

  register(): void {
    this._subscriptions.push(...rxjsBusIpcForwarder.register(), ...rxjsBusUsageHistoryRecorder.register())
  }

  unregister(): void {
    this._subscriptions.forEach((subscription) => {
      subscription.unsubscribe()
    })
    this._subscriptions.length = 0
  }
}

export const rxjsBusRouterSingleton = singletonPattern(() => {
  return new _RxjsBusRouter()
})
