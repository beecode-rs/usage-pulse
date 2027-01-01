import { singletonPattern } from '@beecode/msh-util'

import { UsageHistoryChartLineToneMapper } from '#src/renderer/src/business/enum/usage-history-chart-line-tone-mapper-enum'
import { constant } from '#src/renderer/src/util/constant'
import { dateUtil } from '#src/renderer/src/util/date-util'
import { type UsageHistorySampleModel } from '#src/shared/business/model/usage-history-model'

type PlotBox = { bottomPx: number; leftPx: number; rightPx: number; topPx: number }

type PlotLine = { isImaginary: boolean; points: PlotPoint[]; tone: UsageHistoryChartLineToneMapper }

type Plot = { imaginaryPoints: PlotPoint[]; lines: PlotLine[]; points: PlotPoint[] }

type PlotPoint = { x: number; y: number }

// A tick of the time axis. at is the start of the hour or the day it sits on, label the bare number drawn
// under it (isLabelled says whether it is drawn at all, labelY where) and popupText the full hour or date
// its popup shows.
type PlotTimeMark = {
  at: number
  isLabelled: boolean
  label: string
  labelY: number
  popupText: string
  x: number
  y1: number
  y2: number
}

export class _UsageHistoryChartService {
  resolveGridLines(): { label: string; labelX: number; x1: number; x2: number; y: number }[] {
    const { maxUsedPercent, paddingPx } = constant.usageHistory.chart
    const box = this._resolvePlotBox()

    return [maxUsedPercent, maxUsedPercent / 2, 0].map((usedPercent) => {
      return {
        label: `${String(usedPercent)}%`,
        labelX: box.leftPx - 2 * paddingPx,
        x1: box.leftPx,
        x2: box.rightPx,
        y: this._resolveUsedPercentY({ box, usedPercent }),
      }
    })
  }

  resolveHoveredSampleIndex(params: { pointerX: number; points: PlotPoint[] }): number | undefined {
    const { pointerX, points } = params
    const { hoverHitRadiusPx } = constant.usageHistory.chart

    return this._resolveNearestIndex({ hitRadiusPx: hoverHitRadiusPx, pointerX, xs: points.map((point) => point.x) })
  }

  resolveHoveredTimeMarkIndex(params: {
    pointerX: number
    pointerY: number
    timeMarks: Pick<PlotTimeMark, 'x'>[]
  }): number | undefined {
    const { pointerX, pointerY, timeMarks } = params
    const { timeMarkHoverHitRadiusPx } = constant.usageHistory.chart
    // The band under the plot box belongs to the time axis: a pointer there picks a mark, never a sample.
    if (pointerY < this._resolvePlotBox().bottomPx) {
      return undefined
    }

    return this._resolveNearestIndex({
      hitRadiusPx: timeMarkHoverHitRadiusPx,
      pointerX,
      xs: timeMarks.map((timeMark) => timeMark.x),
    })
  }

  resolveLineAngleDegrees(params: { from: PlotPoint; to: PlotPoint }): number {
    const { from, to } = params
    const box = this._resolvePlotBox()
    // The plot box is wider than it is high, so both distances are taken as shares of the box: the diagonal from
    // 0 percent at the frame start to 100 percent at the frame end is 45 degrees, whatever the size of the chart.
    const timeShare = (to.x - from.x) / (box.rightPx - box.leftPx)
    // The y axis of the viewBox grows downwards, so a line that rises has a positive angle.
    const usedShare = (from.y - to.y) / (box.bottomPx - box.topPx)

    return (Math.atan2(usedShare, timeShare) * 180) / Math.PI
  }

  resolveLineClassName(params: { line: PlotLine }): string {
    const { line } = params
    const classes = ['usage-history-chart-line']
    if (line.isImaginary) {
      classes.push('is-imaginary')
    }
    if (line.tone === UsageHistoryChartLineToneMapper.BAD) {
      classes.push('is-bad')
    } else if (line.tone === UsageHistoryChartLineToneMapper.GOOD) {
      classes.push('is-good')
    }

    return classes.join(' ')
  }

  resolveLineTone(params: { angleDegrees: number }): UsageHistoryChartLineToneMapper {
    const { angleDegrees } = params
    const { lineToneMaxBadAngleDegrees, lineToneMaxNeutralAngleDegrees } = constant.usageHistory.chart
    if (angleDegrees <= lineToneMaxBadAngleDegrees) {
      return UsageHistoryChartLineToneMapper.BAD
    }
    if (angleDegrees <= lineToneMaxNeutralAngleDegrees) {
      return UsageHistoryChartLineToneMapper.NEUTRAL
    }

    return UsageHistoryChartLineToneMapper.GOOD
  }

  resolvePlot(params: { samples: UsageHistorySampleModel[]; windowEndAt: number; windowStartAt: number }): Plot {
    const { samples, windowEndAt, windowStartAt } = params
    const box = this._resolvePlotBox()
    const frameMs = windowEndAt - windowStartAt
    const points = this.resolvePlotPoints({ samples, windowEndAt, windowStartAt })
    const firstPoint = points[0]
    const lastPoint = points[points.length - 1]
    if (firstPoint === undefined || lastPoint === undefined) {
      return { imaginaryPoints: [], lines: [], points }
    }

    const { imaginaryPointMinGapPx, maxUsedPercent } = constant.usageHistory.chart
    const imaginaryPoints: PlotPoint[] = []
    const lines: PlotLine[] = []
    // The frame starts at 0 percent used, so the imaginary start point sits on the bottom-left corner of the plot.
    const imaginaryStartPoint = {
      x: this._resolveTimeX({ at: windowStartAt, box, frameMs, windowStartAt }),
      y: this._resolveUsedPercentY({ box, usedPercent: 0 }),
    }
    // The allowance is estimated to be used up by the frame end, so the imaginary end point sits on the top-right
    // corner of the plot.
    const imaginaryEndPoint = {
      x: this._resolveTimeX({ at: windowEndAt, box, frameMs, windowStartAt }),
      y: this._resolveUsedPercentY({ box, usedPercent: maxUsedPercent }),
    }

    if (firstPoint.x - imaginaryStartPoint.x > imaginaryPointMinGapPx) {
      imaginaryPoints.push(imaginaryStartPoint)
      lines.push({
        isImaginary: true,
        points: [imaginaryStartPoint, firstPoint],
        tone: UsageHistoryChartLineToneMapper.NEUTRAL,
      })
    }
    if (points.length >= 2) {
      lines.push({ isImaginary: false, points, tone: UsageHistoryChartLineToneMapper.NEUTRAL })
    }
    if (imaginaryEndPoint.x - lastPoint.x > imaginaryPointMinGapPx) {
      imaginaryPoints.push(imaginaryEndPoint)
      // The tone of the end line compares the allowance left with the time left: flatter than the diagonal of the
      // plot, less allowance than time is left; steeper, more allowance than time is left.
      lines.push({
        isImaginary: true,
        points: [lastPoint, imaginaryEndPoint],
        tone: this.resolveLineTone({
          angleDegrees: this.resolveLineAngleDegrees({ from: lastPoint, to: imaginaryEndPoint }),
        }),
      })
    }

    return { imaginaryPoints, lines, points }
  }

  resolvePlotPoints(params: {
    samples: UsageHistorySampleModel[]
    windowEndAt: number
    windowStartAt: number
  }): PlotPoint[] {
    const { samples, windowEndAt, windowStartAt } = params
    const box = this._resolvePlotBox()
    const frameMs = windowEndAt - windowStartAt

    return samples.map((sample) => {
      return {
        x: this._resolveClamped({
          max: box.rightPx,
          min: box.leftPx,
          value: this._resolveTimeX({ at: sample.fetchedAt, box, frameMs, windowStartAt }),
        }),
        y: this._resolveClamped({
          max: box.bottomPx,
          min: box.topPx,
          value: this._resolveUsedPercentY({ box, usedPercent: sample.usedPercent }),
        }),
      }
    })
  }

  resolvePointerViewBoxX(params: { clientX: number; rectLeftPx: number; rectWidthPx: number }): number {
    const { clientX, rectLeftPx, rectWidthPx } = params

    return this._resolveViewBoxCoordinate({
      clientPx: clientX,
      rectPx: rectWidthPx,
      rectStartPx: rectLeftPx,
      viewBoxPx: constant.usageHistory.chart.widthPx,
    })
  }

  resolvePointerViewBoxY(params: { clientY: number; rectHeightPx: number; rectTopPx: number }): number {
    const { clientY, rectHeightPx, rectTopPx } = params

    return this._resolveViewBoxCoordinate({
      clientPx: clientY,
      rectPx: rectHeightPx,
      rectStartPx: rectTopPx,
      viewBoxPx: constant.usageHistory.chart.heightPx,
    })
  }

  resolvePointPresentation(params: { hoveredSampleIndex: number | undefined; index: number }): {
    className: string
    radiusPx: number
  } {
    const { hoveredSampleIndex, index } = params
    const { hoveredPointRadiusPx, pointRadiusPx } = constant.usageHistory.chart

    if (index === hoveredSampleIndex) {
      return { className: 'usage-history-chart-point is-hovered', radiusPx: hoveredPointRadiusPx }
    }

    return { className: 'usage-history-chart-point', radiusPx: pointRadiusPx }
  }

  resolvePointsAttribute(params: { points: PlotPoint[] }): string {
    const { points } = params

    return points
      .map((point) => {
        return `${String(point.x)},${String(point.y)}`
      })
      .join(' ')
  }

  resolvePopupPosition(params: {
    hoveredSampleIndex: number | undefined
    points: PlotPoint[]
    popupWidthPx: number
  }): { x: number; y: number } | undefined {
    const { hoveredSampleIndex, points, popupWidthPx } = params
    const hoveredPoint = points[hoveredSampleIndex ?? -1]
    if (hoveredPoint === undefined) {
      return undefined
    }

    return this._resolvePopupPosition({
      anchorX: hoveredPoint.x,
      anchorY: hoveredPoint.y,
      popupHeightPx: constant.usageHistory.chart.popup.heightPx,
      popupWidthPx,
    })
  }

  resolvePopupTimeText(params: { sample: UsageHistorySampleModel; samples: UsageHistorySampleModel[] }): string {
    const { sample, samples } = params
    if (this._isSingleDay({ samples })) {
      return dateUtil.formatHourMinute(sample.fetchedAt)
    }

    return dateUtil.formatDateHourMinute(sample.fetchedAt)
  }

  // The width of the popup box: the padding on both sides of its widest line of text, so the text keeps the same
  // distance from every edge. A line that is not on screen yet has no width (undefined); before any line is
  // measured the box takes fallbackWidthPx.
  resolvePopupWidthPx(params: { textWidthsPx: (number | undefined)[] }): number {
    const { textWidthsPx } = params
    const { fallbackWidthPx, paddingPx } = constant.usageHistory.chart.popup
    const measuredWidthsPx = textWidthsPx.filter((textWidthPx): textWidthPx is number => {
      return textWidthPx !== undefined
    })

    if (measuredWidthsPx.length === 0) {
      return fallbackWidthPx
    }

    return paddingPx * 2 + Math.max(...measuredWidthsPx)
  }

  // How many marks apart two labels stand: every n-th mark is labelled, n the smallest count that keeps two labels
  // at least timeMarkLabelMinSpacingPx apart. A frame without length has no marks to space.
  resolveTimeMarkLabelStride(params: { windowEndAt: number; windowStartAt: number }): number {
    const { windowEndAt, windowStartAt } = params
    const { timeMarkLabelMinSpacingPx } = constant.usageHistory.chart
    const frameMs = windowEndAt - windowStartAt
    if (frameMs <= 0) {
      return 1
    }
    const box = this._resolvePlotBox()
    const stepMs = this.resolveTimeMarkStepMs({ windowEndAt, windowStartAt })
    const markSpacingPx = (stepMs / frameMs) * (box.rightPx - box.leftPx)

    return Math.max(1, Math.ceil(timeMarkLabelMinSpacingPx / markSpacingPx))
  }

  // The number under a mark, and nothing else: the hour of the day for an hour, the day of the month for a day.
  resolveTimeMarkLabelText(params: { at: number; windowEndAt: number; windowStartAt: number }): string {
    const { at, windowEndAt, windowStartAt } = params
    if (this._isTimeMarkDayStep({ windowEndAt, windowStartAt })) {
      return dateUtil.formatDayOfMonth(at)
    }

    return dateUtil.formatHourOfDay(at)
  }

  resolveTimeMarks(params: { windowEndAt: number; windowStartAt: number }): PlotTimeMark[] {
    const { windowEndAt, windowStartAt } = params
    const box = this._resolvePlotBox()
    const frameMs = windowEndAt - windowStartAt
    const { timeMarkLabelHeightPx, timeMarkLengthPx } = constant.usageHistory.chart
    const labelStride = this.resolveTimeMarkLabelStride({ windowEndAt, windowStartAt })
    const labelY = box.bottomPx + timeMarkLengthPx + timeMarkLabelHeightPx / 2

    return this._resolveTimeMarkStartAts({ windowEndAt, windowStartAt }).map((at, index) => {
      const markParams = { at, windowEndAt, windowStartAt }

      return {
        at,
        isLabelled: index % labelStride === 0,
        label: this.resolveTimeMarkLabelText(markParams),
        labelY,
        popupText: this.resolveTimeMarkPopupText(markParams),
        x: this._resolveTimeX({ at, box, frameMs, windowStartAt }),
        y1: box.bottomPx,
        y2: box.bottomPx + timeMarkLengthPx,
      }
    })
  }

  // The popup of a time mark sits centered above its tick, like the popup of a sample above its point.
  resolveTimeMarkPopupPosition(params: {
    hoveredTimeMarkIndex: number | undefined
    popupWidthPx: number
    timeMarks: Pick<PlotTimeMark, 'x' | 'y1'>[]
  }): { x: number; y: number } | undefined {
    const { hoveredTimeMarkIndex, popupWidthPx, timeMarks } = params
    const hoveredTimeMark = timeMarks[hoveredTimeMarkIndex ?? -1]
    if (hoveredTimeMark === undefined) {
      return undefined
    }

    return this._resolvePopupPosition({
      anchorX: hoveredTimeMark.x,
      anchorY: hoveredTimeMark.y1,
      popupHeightPx: constant.usageHistory.chart.popup.timeMarkHeightPx,
      popupWidthPx,
    })
  }

  // The popup text tells the hour or the date a mark stands for in full: the 24-hour hour of an hour mark, with
  // the date in front once the frame spans more than one day; the date of a day mark.
  resolveTimeMarkPopupText(params: { at: number; windowEndAt: number; windowStartAt: number }): string {
    const { at, windowEndAt, windowStartAt } = params
    if (this._isTimeMarkDayStep({ windowEndAt, windowStartAt })) {
      return dateUtil.formatDate(at)
    }
    if (this._isSingleDayFrame({ windowEndAt, windowStartAt })) {
      return dateUtil.formatHourMinute(at)
    }

    return dateUtil.formatDateHourMinute(at)
  }

  resolveTimeMarkPresentation(params: { hoveredTimeMarkIndex: number | undefined; index: number }): {
    className: string
    labelClassName: string
  } {
    const { hoveredTimeMarkIndex, index } = params
    if (index === hoveredTimeMarkIndex) {
      return {
        className: 'usage-history-chart-time-mark is-hovered',
        labelClassName: 'usage-history-chart-time-mark-label is-hovered',
      }
    }

    return {
      className: 'usage-history-chart-time-mark',
      labelClassName: 'usage-history-chart-time-mark-label',
    }
  }

  resolveTimeMarkStepMs(params: { windowEndAt: number; windowStartAt: number }): number {
    const { windowEndAt, windowStartAt } = params
    const { timeMarkDayStepMs, timeMarkHourStepMaxFrameMs, timeMarkHourStepMs } = constant.usageHistory.chart
    // A frame of two days or less is split by hours, a longer one by days.
    if (windowEndAt - windowStartAt <= timeMarkHourStepMaxFrameMs) {
      return timeMarkHourStepMs
    }

    return timeMarkDayStepMs
  }

  protected _isSingleDay(params: { samples: UsageHistorySampleModel[] }): boolean {
    const { samples } = params
    const firstSample = samples[0]
    if (firstSample === undefined) {
      return true
    }
    const firstDayText = dateUtil.formatDate(firstSample.fetchedAt)

    return samples.every((sample) => {
      return dateUtil.formatDate(sample.fetchedAt) === firstDayText
    })
  }

  // Whether a frame lies on one calendar day. The frame ends at windowEndAt without including it, so its last
  // moment is the millisecond before: a frame that ends at midnight still lies on one day.
  protected _isSingleDayFrame(params: { windowEndAt: number; windowStartAt: number }): boolean {
    const { windowEndAt, windowStartAt } = params

    return dateUtil.formatDate(windowStartAt) === dateUtil.formatDate(windowEndAt - 1)
  }

  protected _isTimeMarkDayStep(params: { windowEndAt: number; windowStartAt: number }): boolean {
    const { windowEndAt, windowStartAt } = params

    return this.resolveTimeMarkStepMs({ windowEndAt, windowStartAt }) === constant.usageHistory.chart.timeMarkDayStepMs
  }

  protected _resolveClamped(params: { max: number; min: number; value: number }): number {
    const { max, min, value } = params

    return Math.min(Math.max(value, min), max)
  }

  // The index of the x nearest to the pointer, when it lies within hitRadiusPx of it, else undefined.
  protected _resolveNearestIndex(params: { hitRadiusPx: number; pointerX: number; xs: number[] }): number | undefined {
    const { hitRadiusPx, pointerX, xs } = params
    const nearest = xs.reduce<{ distancePx: number; index: number }>(
      (current, x, index) => {
        const distancePx = Math.abs(x - pointerX)
        if (distancePx >= current.distancePx) {
          return current
        }

        return { distancePx, index }
      },
      { distancePx: Number.POSITIVE_INFINITY, index: -1 },
    )

    if (nearest.distancePx > hitRadiusPx) {
      return undefined
    }

    return nearest.index
  }

  protected _resolvePlotBox(): PlotBox {
    const { gridLabelGutterPx, heightPx, paddingPx, timeMarkLabelHeightPx, timeMarkLengthPx, widthPx } =
      constant.usageHistory.chart

    return {
      // Under the plot box sit the ticks of the time axis and the band of their labels, then the padding.
      bottomPx: heightPx - paddingPx - timeMarkLengthPx - timeMarkLabelHeightPx,
      leftPx: paddingPx + gridLabelGutterPx,
      rightPx: widthPx - paddingPx,
      topPx: paddingPx,
    }
  }

  protected _resolvePopupPosition(params: {
    anchorX: number
    anchorY: number
    popupHeightPx: number
    popupWidthPx: number
  }): { x: number; y: number } {
    const { anchorX, anchorY, popupHeightPx, popupWidthPx } = params
    const { heightPx, widthPx } = constant.usageHistory.chart

    return {
      x: this._resolveClamped({ max: widthPx - popupWidthPx, min: 0, value: anchorX - popupWidthPx / 2 }),
      y: this._resolveClamped({
        max: heightPx - popupHeightPx,
        min: 0,
        value: this._resolvePopupTopY({ anchorY, heightPx: popupHeightPx }),
      }),
    }
  }

  protected _resolvePopupTopY(params: { anchorY: number; heightPx: number }): number {
    const { anchorY, heightPx } = params
    const { offsetPx } = constant.usageHistory.chart.popup
    const topAboveY = anchorY - offsetPx - heightPx
    if (topAboveY >= 0) {
      return topAboveY
    }

    return anchorY + offsetPx
  }

  protected _resolveTimeMarkStartAts(params: { windowEndAt: number; windowStartAt: number }): number[] {
    const { windowEndAt, windowStartAt } = params
    const boundaries = { endAt: windowEndAt, startAt: windowStartAt }
    if (this._isTimeMarkDayStep({ windowEndAt, windowStartAt })) {
      return dateUtil.resolveDayStartsBetween(boundaries)
    }

    return dateUtil.resolveHourStartsBetween(boundaries)
  }

  protected _resolveTimeX(params: { at: number; box: PlotBox; frameMs: number; windowStartAt: number }): number {
    const { at, box, frameMs, windowStartAt } = params
    if (frameMs === 0) {
      return box.leftPx
    }

    return box.leftPx + ((at - windowStartAt) / frameMs) * (box.rightPx - box.leftPx)
  }

  protected _resolveUsedPercentY(params: { box: PlotBox; usedPercent: number }): number {
    const { box, usedPercent } = params

    return box.bottomPx - (usedPercent / constant.usageHistory.chart.maxUsedPercent) * (box.bottomPx - box.topPx)
  }

  protected _resolveViewBoxCoordinate(params: {
    clientPx: number
    rectPx: number
    rectStartPx: number
    viewBoxPx: number
  }): number {
    const { clientPx, rectPx, rectStartPx, viewBoxPx } = params

    if (rectPx === 0) {
      return 0
    }

    return ((clientPx - rectStartPx) / rectPx) * viewBoxPx
  }
}

export const usageHistoryChartServiceSingleton = singletonPattern((): _UsageHistoryChartService => {
  return new _UsageHistoryChartService()
})
