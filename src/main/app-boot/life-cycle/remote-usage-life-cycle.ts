import { LifeCycle } from '@beecode/msh-app-boot'

import { remoteUsageServiceSingleton } from '#src/main/business/service/remote-usage-service-singleton'

export class RemoteUsageLifeCycle extends LifeCycle<void> {
  protected readonly _remoteUsageService = remoteUsageServiceSingleton()

  constructor() {
    super({ name: 'remote usage' })
  }

  protected _createFn(): Promise<void> {
    this._remoteUsageService.start()

    return Promise.resolve()
  }

  protected _destroyFn(): Promise<void> {
    this._remoteUsageService.stop()

    return Promise.resolve()
  }
}
