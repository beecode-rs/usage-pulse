import { type TrackerTriggerResult } from '#src/shared/business/model/tracker-trigger-model'
import { type ProviderSnapshot } from '#src/shared/business/model/usage-model'
import { TrackerTriggerService } from '#src/shared/business/service/tracker-trigger-service'

export const usageRemoteTrackerService = {
  // Local trackers report trigger errors through the IPC result; remote trackers carry them on the snapshot.
  resolveTriggerErrorMessage: (params: {
    isTriggerOk: boolean
    providerSnapshot: ProviderSnapshot
    triggerResult?: TrackerTriggerResult
  }): string => {
    const { isTriggerOk, providerSnapshot, triggerResult } = params

    if (triggerResult !== undefined) {
      return isTriggerOk ? '' : new TrackerTriggerService().resolveErrorMessage({ triggerResult })
    }

    if (providerSnapshot.remoteServerId === undefined) {
      return ''
    }

    return providerSnapshot.triggerErrorMessage ?? ''
  },
}
