// Contract harness for dateUtil.formatHourMinute, dateUtil.formatDate,
// dateUtil.formatDateHourMinute, dateUtil.formatDateRange,
// dateUtil.formatDayOfMonth, dateUtil.formatHourOfDay,
// dateUtil.resolveDayStartsBetween and dateUtil.resolveHourStartsBetween. The
// functions work through the local time zone and the default locale of the
// process, so a fixed epoch in the yaml would read differently on every
// machine. The harness builds the timestamps from local wall-clock parts
// (January and December 2026, months without a daylight saving change) and
// calls the real function, so the terms pin the format itself: the hour cycle
// h23 (midnight is 00, never 24), the two digits of every date and time part,
// the bare day of the month and the bare hour of the day that label the time
// marks of the chart, the date shown once when both ends fall on the same day,
// the two lines of a range, and the day and hour starts strictly inside a
// frame, which the harness reads back as "YYYY-MM-DD HH:mm" in local time.

import { dateUtil } from '#src/renderer/src/util/date-util'

export const dateUtilContractHarness = {
  formatDateAtLocalTime: (params: { day: number; monthIndex: number }): string => {
    const { day, monthIndex } = params

    return dateUtil.formatDate(new Date(2026, monthIndex, day).getTime())
  },

  formatDateHourMinuteAtLocalTime: (params: {
    day: number
    hour: number
    minute: number
    monthIndex: number
  }): string => {
    const { day, hour, minute, monthIndex } = params

    return dateUtil.formatDateHourMinute(new Date(2026, monthIndex, day, hour, minute).getTime())
  },

  formatDateRangeAtLocalTime: (params: {
    end: { day: number; hour: number; minute: number }
    start: { day: number; hour: number; minute: number }
  }): string => {
    const { end, start } = params

    return dateUtil.formatDateRange({
      endAt: new Date(2026, 11, end.day, end.hour, end.minute).getTime(),
      startAt: new Date(2026, 11, start.day, start.hour, start.minute).getTime(),
    })
  },

  formatDayOfMonthAtLocalTime: (params: { day: number; monthIndex: number }): string => {
    const { day, monthIndex } = params

    return dateUtil.formatDayOfMonth(new Date(2026, monthIndex, day).getTime())
  },

  formatHourMinuteAtLocalTime: (params: { hour: number; minute: number }): string => {
    const { hour, minute } = params

    return dateUtil.formatHourMinute(new Date(2026, 0, 15, hour, minute).getTime())
  },

  formatHourOfDayAtLocalTime: (params: { hour: number }): string => {
    const { hour } = params

    return dateUtil.formatHourOfDay(new Date(2026, 0, 15, hour).getTime())
  },

  resolveDayStartsAtLocalTime: (params: {
    end: { day: number; hour: number; minute: number }
    start: { day: number; hour: number; minute: number }
  }): string[] => {
    const { end, start } = params

    return dateUtil
      .resolveDayStartsBetween({
        endAt: new Date(2026, 11, end.day, end.hour, end.minute).getTime(),
        startAt: new Date(2026, 11, start.day, start.hour, start.minute).getTime(),
      })
      .map((dayStartAt) => {
        return dateUtil.formatDateHourMinute(dayStartAt)
      })
  },

  resolveHourStartsAtLocalTime: (params: {
    end: { day: number; hour: number; minute: number }
    start: { day: number; hour: number; minute: number }
  }): string[] => {
    const { end, start } = params

    return dateUtil
      .resolveHourStartsBetween({
        endAt: new Date(2026, 11, end.day, end.hour, end.minute).getTime(),
        startAt: new Date(2026, 11, start.day, start.hour, start.minute).getTime(),
      })
      .map((hourStartAt) => {
        return dateUtil.formatDateHourMinute(hourStartAt)
      })
  },
}
