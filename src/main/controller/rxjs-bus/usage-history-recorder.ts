import { AppEventType } from '#src/main/business/enum/app-event-type-enum'
import { appEventBusSingleton } from '#src/main/business/service/app-event-bus-singleton'
import { usageHistoryServiceSingleton } from '#src/main/business/service/usage-history-service-singleton'

export const rxjsBusUsageHistoryRecorder = {
  register: (): { unsubscribe: () => void }[] => {
    return [
      appEventBusSingleton().subscribe({
        listener: (snapshot) => {
          void usageHistoryServiceSingleton().recordFetchedSnapshot({ snapshot })
        },
        type: AppEventType.USAGE_SNAPSHOT,
      }),
    ]
  },
}
