// Contract harness for the usage history chart service. The msh-test-contractor
// result matcher serializes a result with JSON.stringify and the sorted list of
// the result's own keys as the replacer, so the items of an array of objects (the
// plot points, the grid lines, the lines of the plot, the time marks) are
// skipped and a term on the service could not pin them. This harness projects
// every point into one "x,y" string, every grid line into one
// "label labelX x1 x2 y" string, every line of the plot into one
// "real|imaginary tone x,y x,y" string and every time mark into one
// "label popupText x y1 y2" string (the label is "-" for a mark that is not
// labelled), which compare as scalar arrays. The labels of the labelled marks
// alone are projected as a scalar array of their own. The label of one mark,
// the text of its popup and the distance of two labels are scalars by nature:
// their helpers, like those of the popups of the samples, build the frame of
// December 2026 from local wall-clock parts (the distance of two labels
// depends on the length of the frame alone, so its helper takes plain
// timestamps) and forward the result untouched. The scalar helpers are
// forwarded to the service's own methods without any wrapping of the result, so
// their terms exercise the service itself. The service is a class behind its
// accessor, so every helper reaches it through usageHistoryChartServiceSingleton().
// The popup text and width depend on the calendar day of the samples, and the
// time marks sit on the starts of the local hours and days, so their helpers
// take the days of December 2026 and build the samples and the frame from local
// wall-clock parts instead of a fixed epoch.

import { UsageHistoryChartLineToneMapper } from '#src/renderer/src/business/enum/usage-history-chart-line-tone-mapper-enum'
import { usageHistoryChartServiceSingleton } from '#src/renderer/src/business/service/usage-history-chart-service-singleton'
import { UsageWindowKindMapper } from '#src/shared/business/enum/usage-window-kind-mapper-enum'
import { type UsageHistorySampleModel } from '#src/shared/business/model/usage-history-model'

const buildSample = (params: { day: number; hour: number; minute: number }): UsageHistorySampleModel => {
  const { day, hour, minute } = params

  return {
    fetchedAt: new Date(2026, 11, day, hour, minute).getTime(),
    usedPercent: 0,
    windowEndAt: 0,
    windowKind: UsageWindowKindMapper.FIVE_HOUR_WINDOW,
    windowStartAt: 0,
  }
}

const buildSamples = (days: number[]): UsageHistorySampleModel[] => {
  return days.map((day) => {
    return buildSample({ day, hour: 12, minute: 0 })
  })
}

type LocalTime = { day: number; hour: number; minute: number }

const toLocalTimeAt = (localTime: LocalTime): number => {
  return new Date(2026, 11, localTime.day, localTime.hour, localTime.minute).getTime()
}

type PlotParams = { samples: UsageHistorySampleModel[]; windowEndAt: number; windowStartAt: number }

const summarizePoint = (point: { x: number; y: number }): string => {
  return `${String(point.x)},${String(point.y)}`
}

const summarizeTimeMark = (timeMark: {
  isLabelled: boolean
  label: string
  popupText: string
  x: number
  y1: number
  y2: number
}): string => {
  return [timeMark.isLabelled ? timeMark.label : '-', timeMark.popupText, timeMark.x, timeMark.y1, timeMark.y2]
    .map((value) => String(value))
    .join(' ')
}

export const usageHistoryChartServiceContractHarness = {
  resolveGridLineSummaries: (): string[] => {
    return usageHistoryChartServiceSingleton()
      .resolveGridLines()
      .map((gridLine) => {
        return [gridLine.label, gridLine.labelX, gridLine.x1, gridLine.x2, gridLine.y]
          .map((value) => String(value))
          .join(' ')
      })
  },

  resolveHoveredSampleIndex: (params: { pointerX: number; points: { x: number; y: number }[] }): number | undefined => {
    return usageHistoryChartServiceSingleton().resolveHoveredSampleIndex(params)
  },

  resolveHoveredTimeMarkIndex: (params: {
    pointerX: number
    pointerY: number
    timeMarks: { x: number }[]
  }): number | undefined => {
    return usageHistoryChartServiceSingleton().resolveHoveredTimeMarkIndex(params)
  },

  resolveLineAngleDegrees: (params: { from: { x: number; y: number }; to: { x: number; y: number } }): number => {
    return usageHistoryChartServiceSingleton().resolveLineAngleDegrees(params)
  },

  resolveLineClassName: (params: {
    line: { isImaginary: boolean; points: { x: number; y: number }[]; tone: UsageHistoryChartLineToneMapper }
  }): string => {
    return usageHistoryChartServiceSingleton().resolveLineClassName(params)
  },

  resolveLineTone: (params: { angleDegrees: number }): UsageHistoryChartLineToneMapper => {
    return usageHistoryChartServiceSingleton().resolveLineTone(params)
  },

  resolvePlotImaginaryPointSummaries: (params: PlotParams): string[] => {
    return usageHistoryChartServiceSingleton()
      .resolvePlot(params)
      .imaginaryPoints.map((point) => {
        return summarizePoint(point)
      })
  },

  resolvePlotLineSummaries: (params: PlotParams): string[] => {
    return usageHistoryChartServiceSingleton()
      .resolvePlot(params)
      .lines.map((line) => {
        return [
          line.isImaginary ? 'imaginary' : 'real',
          line.tone,
          ...line.points.map((point) => summarizePoint(point)),
        ].join(' ')
      })
  },

  resolvePlotPointSummaries: (params: PlotParams): string[] => {
    return usageHistoryChartServiceSingleton()
      .resolvePlotPoints(params)
      .map((point) => {
        return summarizePoint(point)
      })
  },

  resolvePointerViewBoxX: (params: { clientX: number; rectLeftPx: number; rectWidthPx: number }): number => {
    return usageHistoryChartServiceSingleton().resolvePointerViewBoxX(params)
  },

  resolvePointerViewBoxY: (params: { clientY: number; rectHeightPx: number; rectTopPx: number }): number => {
    return usageHistoryChartServiceSingleton().resolvePointerViewBoxY(params)
  },

  resolvePointPresentation: (params: {
    hoveredSampleIndex: number | undefined
    index: number
  }): {
    className: string
    radiusPx: number
  } => {
    return usageHistoryChartServiceSingleton().resolvePointPresentation(params)
  },

  resolvePointsAttribute: (params: { points: { x: number; y: number }[] }): string => {
    return usageHistoryChartServiceSingleton().resolvePointsAttribute(params)
  },

  resolvePopupPosition: (params: {
    hoveredSampleIndex: number | undefined
    points: { x: number; y: number }[]
    popupWidthPx: number
  }): { x: number; y: number } | undefined => {
    return usageHistoryChartServiceSingleton().resolvePopupPosition(params)
  },

  resolvePopupTimeTextAtLocalTime: (params: {
    day: number
    hour: number
    minute: number
    sampleDays: number[]
  }): string => {
    const { day, hour, minute, sampleDays } = params

    return usageHistoryChartServiceSingleton().resolvePopupTimeText({
      sample: buildSample({ day, hour, minute }),
      samples: buildSamples(sampleDays),
    })
  },

  resolvePopupWidthPx: (params: { textWidthsPx: (number | undefined)[] }): number => {
    return usageHistoryChartServiceSingleton().resolvePopupWidthPx(params)
  },

  resolveTimeMarkLabelsAtLocalTime: (params: { end: LocalTime; start: LocalTime }): string[] => {
    const { end, start } = params

    return usageHistoryChartServiceSingleton()
      .resolveTimeMarks({ windowEndAt: toLocalTimeAt(end), windowStartAt: toLocalTimeAt(start) })
      .filter((timeMark) => {
        return timeMark.isLabelled
      })
      .map((timeMark) => {
        return timeMark.label
      })
  },

  resolveTimeMarkLabelStride: (params: { windowEndAt: number; windowStartAt: number }): number => {
    return usageHistoryChartServiceSingleton().resolveTimeMarkLabelStride(params)
  },

  resolveTimeMarkLabelTextAtLocalTime: (params: { at: LocalTime; end: LocalTime; start: LocalTime }): string => {
    const { at, end, start } = params

    return usageHistoryChartServiceSingleton().resolveTimeMarkLabelText({
      at: toLocalTimeAt(at),
      windowEndAt: toLocalTimeAt(end),
      windowStartAt: toLocalTimeAt(start),
    })
  },

  resolveTimeMarkPopupPosition: (params: {
    hoveredTimeMarkIndex: number | undefined
    popupWidthPx: number
    timeMarks: { x: number; y1: number }[]
  }): { x: number; y: number } | undefined => {
    return usageHistoryChartServiceSingleton().resolveTimeMarkPopupPosition(params)
  },

  resolveTimeMarkPopupTextAtLocalTime: (params: { at: LocalTime; end: LocalTime; start: LocalTime }): string => {
    const { at, end, start } = params

    return usageHistoryChartServiceSingleton().resolveTimeMarkPopupText({
      at: toLocalTimeAt(at),
      windowEndAt: toLocalTimeAt(end),
      windowStartAt: toLocalTimeAt(start),
    })
  },

  resolveTimeMarkPresentation: (params: {
    hoveredTimeMarkIndex: number | undefined
    index: number
  }): {
    className: string
    labelClassName: string
  } => {
    return usageHistoryChartServiceSingleton().resolveTimeMarkPresentation(params)
  },

  resolveTimeMarksAtLocalTime: (params: { end: LocalTime; start: LocalTime }): string[] => {
    const { end, start } = params

    return usageHistoryChartServiceSingleton()
      .resolveTimeMarks({ windowEndAt: toLocalTimeAt(end), windowStartAt: toLocalTimeAt(start) })
      .map((timeMark) => {
        return summarizeTimeMark(timeMark)
      })
  },

  resolveTimeMarkStepMs: (params: { windowEndAt: number; windowStartAt: number }): number => {
    return usageHistoryChartServiceSingleton().resolveTimeMarkStepMs(params)
  },
}
