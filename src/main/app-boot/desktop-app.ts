import { AppFlow } from '@beecode/msh-app-boot'

import { AppWindowLifeCycle } from '#src/main/app-boot/life-cycle/app-window-life-cycle'
import { DatabaseLifeCycle } from '#src/main/app-boot/life-cycle/database-life-cycle'
import { IpcRegistrationLifeCycle } from '#src/main/app-boot/life-cycle/ipc-registration-life-cycle'
import { MobileServerLifeCycle } from '#src/main/app-boot/life-cycle/mobile-server-life-cycle'
import { PowerEventsLifeCycle } from '#src/main/app-boot/life-cycle/power-events-life-cycle'
import { RemoteUsageLifeCycle } from '#src/main/app-boot/life-cycle/remote-usage-life-cycle'
import { RxjsBusLifeCycle } from '#src/main/app-boot/life-cycle/rxjs-bus-life-cycle'
import { SessionsPollLifeCycle } from '#src/main/app-boot/life-cycle/sessions-poll-life-cycle'
import { SettingsLifeCycle } from '#src/main/app-boot/life-cycle/settings-life-cycle'
import { UpdateCheckLifeCycle } from '#src/main/app-boot/life-cycle/update-check-life-cycle'
import { UsagePollLifeCycle } from '#src/main/app-boot/life-cycle/usage-poll-life-cycle'

export class DesktopApp extends AppFlow {
  constructor() {
    super(
      new SettingsLifeCycle(),
      new DatabaseLifeCycle(),
      new AppWindowLifeCycle(),
      new IpcRegistrationLifeCycle(),
      new RxjsBusLifeCycle(),
      [
        new SessionsPollLifeCycle(),
        new UpdateCheckLifeCycle(),
        new UsagePollLifeCycle(),
        new MobileServerLifeCycle(),
        new RemoteUsageLifeCycle(),
        new PowerEventsLifeCycle(),
      ],
    )
  }
}
