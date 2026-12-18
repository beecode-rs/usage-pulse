import { type TrackerConfig } from '#src/shared/business/model/settings-model'

export class TrackerRefreshIntervalService {
  isWithinWorkHours(params: { evaluatedAt: number; tracker: TrackerConfig }): boolean {
    const { evaluatedAt, tracker } = params
    const localDayMs = this._resolveLocalDayMs({ evaluatedAt })

    if (tracker.workHoursStartMs <= tracker.workHoursEndMs) {
      return localDayMs >= tracker.workHoursStartMs && localDayMs < tracker.workHoursEndMs
    }

    return localDayMs >= tracker.workHoursStartMs || localDayMs < tracker.workHoursEndMs
  }

  resolveActiveRefreshIntervalMs(params: { evaluatedAt: number; tracker: TrackerConfig }): number {
    const { evaluatedAt, tracker } = params

    if (this.isWithinWorkHours({ evaluatedAt, tracker })) {
      return tracker.workHoursRefreshIntervalMs
    }

    return tracker.offHoursRefreshIntervalMs
  }

  protected _resolveLocalDayMs(params: { evaluatedAt: number }): number {
    const { evaluatedAt } = params
    const date = new Date(evaluatedAt)

    return date.getHours() * 3_600_000 + date.getMinutes() * 60_000 + date.getSeconds() * 1000 + date.getMilliseconds()
  }
}
