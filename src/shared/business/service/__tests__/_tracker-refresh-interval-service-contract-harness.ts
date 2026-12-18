import { ProviderIdMapper } from '#src/shared/business/enum/provider-id-mapper-enum'
import { type TrackerConfig } from '#src/shared/business/model/settings-model'
import { TrackerRefreshIntervalService } from '#src/shared/business/service/tracker-refresh-interval-service'
import { constant } from '#src/shared/util/constant'

type TrackerRefreshSchedule = Pick<
  TrackerConfig,
  'offHoursRefreshIntervalMs' | 'workHoursEndMs' | 'workHoursRefreshIntervalMs' | 'workHoursStartMs'
>

type LocalWallClock = {
  localHour: number
  localMillisecond?: number
  localMinute?: number
}

const resolveEvaluatedAt = (wallClock: LocalWallClock): number => {
  const { localHour, localMillisecond = 0, localMinute = 0 } = wallClock

  return new Date(2026, 0, 5, localHour, localMinute, 0, localMillisecond).getTime()
}

const resolveTracker = (schedule: TrackerRefreshSchedule): TrackerConfig => {
  const { defaultModel, defaultPrompt } = constant.trackerTrigger.defaultsByProviderId[ProviderIdMapper.ZAI]

  return {
    accessToken: '',
    id: 'contract-tracker',
    isAutoRefreshPaused: false,
    name: 'Contract Tracker',
    providerId: ProviderIdMapper.ZAI,
    triggerModel: defaultModel,
    triggerPrompt: defaultPrompt,
    ...schedule,
  }
}

const resolveRefreshIntervalServiceParams = (
  params: LocalWallClock & {
    schedule: TrackerRefreshSchedule
  },
): { evaluatedAt: number; tracker: TrackerConfig } => {
  const { localHour, localMillisecond, localMinute, schedule } = params

  return {
    evaluatedAt: resolveEvaluatedAt({ localHour, localMillisecond, localMinute }),
    tracker: resolveTracker(schedule),
  }
}

export const trackerRefreshIntervalServiceContractHarness = {
  isWithinWorkHours(params: LocalWallClock & { schedule: TrackerRefreshSchedule }): boolean {
    return new TrackerRefreshIntervalService().isWithinWorkHours(resolveRefreshIntervalServiceParams(params))
  },

  resolveActiveRefreshIntervalMs(params: LocalWallClock & { schedule: TrackerRefreshSchedule }): number {
    return new TrackerRefreshIntervalService().resolveActiveRefreshIntervalMs(
      resolveRefreshIntervalServiceParams(params),
    )
  },
}
