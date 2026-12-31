// The starts of the calendar units (days or hours) strictly between two
// moments: the unit the startAt falls in (or sits on) is left out, and so is
// a unit start exactly at endAt. align moves the cursor back onto the start of
// the unit it falls in, advance moves it onto the start of the next unit, one
// unit at a time.
const resolveUnitStartsBetween = (params: {
  advance: (date: Date) => void
  align: (date: Date) => void
  endAt: number
  startAt: number
}): number[] => {
  const { advance, align, endAt, startAt } = params
  const cursor = new Date(startAt)
  align(cursor)
  advance(cursor)

  const collect = (unitStartAts: number[]): number[] => {
    const unitStartAt = cursor.getTime()
    if (unitStartAt >= endAt) {
      return unitStartAts
    }
    advance(cursor)

    return collect([...unitStartAts, unitStartAt])
  }

  return collect([])
}

export const dateUtil = {
  formatClockTime: (timestamp: number): string => {
    return new Date(timestamp).toLocaleTimeString([], {
      hour: '2-digit',
      hourCycle: 'h23',
      minute: '2-digit',
      second: '2-digit',
    })
  },

  formatDate: (timestamp: number): string => {
    const date = new Date(timestamp)

    return [
      String(date.getFullYear()),
      String(date.getMonth() + 1).padStart(2, '0'),
      String(date.getDate()).padStart(2, '0'),
    ].join('-')
  },

  formatDateHourMinute: (timestamp: number): string => {
    return `${dateUtil.formatDate(timestamp)} ${dateUtil.formatHourMinute(timestamp)}`
  },

  formatDateRange: (params: { endAt: number; startAt: number }): string => {
    const { endAt, startAt } = params
    const startDateText = dateUtil.formatDate(startAt)

    if (startDateText === dateUtil.formatDate(endAt)) {
      return [startDateText, `${dateUtil.formatHourMinute(startAt)} - ${dateUtil.formatHourMinute(endAt)}`].join('\n')
    }

    return [dateUtil.formatDateHourMinute(startAt), dateUtil.formatDateHourMinute(endAt)].join('\n')
  },

  formatDateTime: (timestamp: number): string => {
    const date = new Date(timestamp)
    const timePart = [
      String(date.getHours()).padStart(2, '0'),
      String(date.getMinutes()).padStart(2, '0'),
      String(date.getSeconds()).padStart(2, '0'),
    ].join(':')

    return `${dateUtil.formatDate(timestamp)} ${timePart}`
  },

  // The day of the month alone, as a plain number: 5, not 05 and not the date.
  formatDayOfMonth: (timestamp: number): string => {
    return String(new Date(timestamp).getDate())
  },

  formatDuration: (durationMs: number): string => {
    const totalMinutes = Math.max(0, Math.floor(durationMs / 60_000))
    const days = Math.floor(totalMinutes / 1440)
    const hours = Math.floor((totalMinutes % 1440) / 60)
    const minutes = totalMinutes % 60

    if (days > 0) {
      return `${String(days)}d ${String(hours)}h`
    }

    if (hours === 0) {
      if (minutes === 0) {
        return 'under 1m'
      }

      return `${String(minutes)}m`
    }

    return `${String(hours)}h ${String(minutes)}m`
  },

  formatHourMinute: (timestamp: number): string => {
    return new Date(timestamp).toLocaleTimeString([], {
      hour: '2-digit',
      hourCycle: 'h23',
      minute: '2-digit',
    })
  },

  // The hour of the day alone, as a plain 24-hour number: 9, not 09 and not 09:00.
  formatHourOfDay: (timestamp: number): string => {
    return String(new Date(timestamp).getHours())
  },

  formatPreciseDuration: (durationMs: number): string => {
    const totalSeconds = Math.max(0, durationMs) / 1000
    const totalMinutes = Math.floor(totalSeconds / 60)
    const hours = Math.floor(totalMinutes / 60)
    const minutes = totalMinutes % 60
    const seconds = Math.floor(totalSeconds % 60)

    if (totalSeconds < 60) {
      return `${totalSeconds.toFixed(1)}s`
    }

    if (hours === 0) {
      return `${String(minutes)}m ${String(seconds)}s`
    }

    return `${String(hours)}h ${String(minutes)}m`
  },

  resolveDayStartsBetween: (params: { endAt: number; startAt: number }): number[] => {
    const { endAt, startAt } = params

    return resolveUnitStartsBetween({
      // Through the calendar, so a day stays a day across a daylight saving change.
      advance: (date) => {
        date.setDate(date.getDate() + 1)
      },
      align: (date) => {
        date.setHours(0, 0, 0, 0)
      },
      endAt,
      startAt,
    })
  },

  resolveHourStartsBetween: (params: { endAt: number; startAt: number }): number[] => {
    const { endAt, startAt } = params

    return resolveUnitStartsBetween({
      // By exactly one hour in time, so the cursor never moves back when the clock does.
      advance: (date) => {
        date.setTime(date.getTime() + 3_600_000)
      },
      align: (date) => {
        date.setMinutes(0, 0, 0)
      },
      endAt,
      startAt,
    })
  },
}
