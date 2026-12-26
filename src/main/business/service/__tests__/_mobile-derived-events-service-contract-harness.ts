import { AppEventType } from '#src/main/business/enum/app-event-type-enum'
import { appEventBusSingleton } from '#src/main/business/service/app-event-bus-singleton'
import { _MobileDerivedEventsService } from '#src/main/business/service/mobile-derived-events-service-singleton'
import { sortedJsonUtil } from '#src/main/business/service/sessions/__tests__/_sorted-json-util'
import { type UsageWarning } from '#src/shared/business/model/mobile-api-model'
import { type SessionInfo, type SessionSnapshot } from '#src/shared/business/model/session-model'
import { type UsageSnapshot } from '#src/shared/business/model/usage-model'

// States "no baseline" explicitly and keeps the unseeded scenarios from
// constructing the sessions poll service graph implicitly through the default
// resolver param.
const resolveNoSessionsSnapshot = (): SessionSnapshot | undefined => {
  return undefined
}

export const mobileDerivedEventsServiceContractHarness = {
  sessionFinishedDeliveries(params: { snapshots: SessionSnapshot[] }): SessionInfo[] {
    const { snapshots } = params
    const deliveries: SessionInfo[] = []
    const subscription = appEventBusSingleton().subscribe({
      listener: (session) => {
        deliveries.push(session)
      },
      type: AppEventType.SESSION_FINISHED,
    })
    const service = new _MobileDerivedEventsService({ resolveCurrentSessionsSnapshot: resolveNoSessionsSnapshot })
    service.start()
    snapshots.forEach((snapshot) => {
      appEventBusSingleton().emit({ payload: snapshot, type: AppEventType.SESSIONS_SNAPSHOT })
    })
    service.stop()
    subscription.unsubscribe()

    return deliveries
  },

  sessionFinishedDeliveriesFromSeededBaseline(params: {
    baselineSnapshot?: SessionSnapshot
    snapshots: SessionSnapshot[]
  }): SessionInfo[] {
    const { baselineSnapshot, snapshots } = params
    const deliveries: SessionInfo[] = []
    const subscription = appEventBusSingleton().subscribe({
      listener: (session) => {
        deliveries.push(session)
      },
      type: AppEventType.SESSION_FINISHED,
    })
    const service = new _MobileDerivedEventsService({
      resolveCurrentSessionsSnapshot: () => baselineSnapshot,
    })
    service.start()
    snapshots.forEach((snapshot) => {
      appEventBusSingleton().emit({ payload: snapshot, type: AppEventType.SESSIONS_SNAPSHOT })
    })
    service.stop()
    subscription.unsubscribe()

    return deliveries
  },

  sessionFinishedDeliveriesJson(params: { snapshots: SessionSnapshot[] }): string {
    const deliveries = mobileDerivedEventsServiceContractHarness.sessionFinishedDeliveries(params)

    return sortedJsonUtil.stringify({ value: deliveries })
  },

  sessionWaitingDeliveries(params: { snapshots: SessionSnapshot[] }): SessionInfo[] {
    const { snapshots } = params
    const deliveries: SessionInfo[] = []
    const subscription = appEventBusSingleton().subscribe({
      listener: (session) => {
        deliveries.push(session)
      },
      type: AppEventType.SESSION_WAITING,
    })
    const service = new _MobileDerivedEventsService({ resolveCurrentSessionsSnapshot: resolveNoSessionsSnapshot })
    service.start()
    snapshots.forEach((snapshot) => {
      appEventBusSingleton().emit({ payload: snapshot, type: AppEventType.SESSIONS_SNAPSHOT })
    })
    service.stop()
    subscription.unsubscribe()

    return deliveries
  },

  usageWarningDeliveries(params: { snapshots: UsageSnapshot[] }): UsageWarning[] {
    const { snapshots } = params
    const deliveries: UsageWarning[] = []
    const subscription = appEventBusSingleton().subscribe({
      listener: (warning) => {
        deliveries.push(warning)
      },
      type: AppEventType.USAGE_WARNING,
    })
    const service = new _MobileDerivedEventsService({ resolveCurrentSessionsSnapshot: resolveNoSessionsSnapshot })
    service.start()
    snapshots.forEach((snapshot) => {
      appEventBusSingleton().emit({ payload: snapshot, type: AppEventType.USAGE_SNAPSHOT })
    })
    service.stop()
    subscription.unsubscribe()

    return deliveries
  },
}
