import { LifeCycle } from '@beecode/msh-app-boot'

import { sessionsPollServiceSingleton } from '#src/main/business/service/sessions/poll-service-singleton'
import { usagePollServiceSingleton } from '#src/main/business/service/usage-poll-service-singleton'
import { AppWindow } from '#src/main/lib/app-window'
import { appWindowStoreSingleton } from '#src/main/lib/app-window-store-singleton'
import { windowVisibilityTrackerSingleton } from '#src/main/lib/window-visibility-tracker-singleton'

export class AppWindowLifeCycle extends LifeCycle<void> {
  protected _unsubscribeWindowVisibility: (() => void) | undefined

  constructor() {
    super({ name: 'app window' })
  }

  protected _createFn(): Promise<void> {
    this._unsubscribeWindowVisibility = windowVisibilityTrackerSingleton().subscribe({
      listener: ({ isVisible }) => {
        usagePollServiceSingleton().setWindowVisibility({ isVisible })
        sessionsPollServiceSingleton().setWindowVisibility({ isVisible })
      },
    })

    const browserWindow = new AppWindow().create()

    appWindowStoreSingleton().setWindow({ window: browserWindow })

    return Promise.resolve()
  }

  protected _destroyFn(): Promise<void> {
    this._unsubscribeWindowVisibility?.()
    this._unsubscribeWindowVisibility = undefined

    appWindowStoreSingleton().closeWindow()

    return Promise.resolve()
  }
}
