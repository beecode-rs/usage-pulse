import { type ReactElement, type PointerEvent as ReactPointerEvent, useRef, useState } from 'react'

import { useSvgTextWidthPx } from '#src/renderer/src/business/hook/use-svg-text-width-px'
import { usageHistoryChartServiceSingleton } from '#src/renderer/src/business/service/usage-history-chart-service-singleton'
import { constant } from '#src/renderer/src/util/constant'
import type { UsageHistorySampleModel } from '#src/shared/business/model/usage-history-model'

export const UsageDashboardHistoryChart = (props: {
  defaultHoveredSampleIndex?: number
  defaultHoveredTimeMarkIndex?: number
  samples: UsageHistorySampleModel[]
  windowEndAt: number
  windowStartAt: number
}): ReactElement => {
  const { defaultHoveredSampleIndex, defaultHoveredTimeMarkIndex, samples, windowEndAt, windowStartAt } = props
  const { heightPx, pointRadiusPx, popup, widthPx } = constant.usageHistory.chart
  const [hoveredSampleIndex, setHoveredSampleIndex] = useState(defaultHoveredSampleIndex)
  const [hoveredTimeMarkIndex, setHoveredTimeMarkIndex] = useState(defaultHoveredTimeMarkIndex)
  const percentTextRef = useRef<SVGTextElement | null>(null)
  const sampleTimeTextRef = useRef<SVGTextElement | null>(null)
  const timeMarkTextRef = useRef<SVGTextElement | null>(null)
  const chartService = usageHistoryChartServiceSingleton()
  const plot = chartService.resolvePlot({ samples, windowEndAt, windowStartAt })
  const points = plot.points
  const gridLines = chartService.resolveGridLines()
  const timeMarks = chartService.resolveTimeMarks({ windowEndAt, windowStartAt })
  const hoveredSample = samples[hoveredSampleIndex ?? -1]
  const hoveredTimeMark = timeMarks[hoveredTimeMarkIndex ?? -1]
  // The lines of the popups, empty while no popup shows. Each is measured once it is on screen, so its box hugs it.
  const percentText = hoveredSample === undefined ? '' : `${String(hoveredSample.usedPercent)}%`
  const sampleTimeText =
    hoveredSample === undefined ? '' : chartService.resolvePopupTimeText({ sample: hoveredSample, samples })
  const timeMarkText = hoveredTimeMark?.popupText ?? ''
  const percentTextWidthPx = useSvgTextWidthPx({ ref: percentTextRef, text: percentText })
  const sampleTimeTextWidthPx = useSvgTextWidthPx({ ref: sampleTimeTextRef, text: sampleTimeText })
  const timeMarkTextWidthPx = useSvgTextWidthPx({ ref: timeMarkTextRef, text: timeMarkText })
  const popupWidthPx = chartService.resolvePopupWidthPx({ textWidthsPx: [percentTextWidthPx, sampleTimeTextWidthPx] })
  const popupPosition = chartService.resolvePopupPosition({ hoveredSampleIndex, points, popupWidthPx })
  const timeMarkPopupWidthPx = chartService.resolvePopupWidthPx({ textWidthsPx: [timeMarkTextWidthPx] })
  const timeMarkPopupPosition = chartService.resolveTimeMarkPopupPosition({
    hoveredTimeMarkIndex,
    popupWidthPx: timeMarkPopupWidthPx,
    timeMarks,
  })

  // A pointer on the plot picks a sample, a pointer under it on the time axis picks a mark; never both at once.
  const handlePointerMove = (event: ReactPointerEvent<SVGSVGElement>): void => {
    const rect = event.currentTarget.getBoundingClientRect()
    const pointerX = chartService.resolvePointerViewBoxX({
      clientX: event.clientX,
      rectLeftPx: rect.left,
      rectWidthPx: rect.width,
    })
    const pointerY = chartService.resolvePointerViewBoxY({
      clientY: event.clientY,
      rectHeightPx: rect.height,
      rectTopPx: rect.top,
    })
    const nextHoveredTimeMarkIndex = chartService.resolveHoveredTimeMarkIndex({ pointerX, pointerY, timeMarks })

    setHoveredTimeMarkIndex(nextHoveredTimeMarkIndex)
    setHoveredSampleIndex(
      nextHoveredTimeMarkIndex === undefined ? chartService.resolveHoveredSampleIndex({ pointerX, points }) : undefined,
    )
  }

  const clearHover = (): void => {
    setHoveredSampleIndex(undefined)
    setHoveredTimeMarkIndex(undefined)
  }

  return (
    <svg
      className="usage-history-chart"
      onPointerCancel={clearHover}
      onPointerLeave={clearHover}
      onPointerMove={handlePointerMove}
      viewBox={`0 0 ${String(widthPx)} ${String(heightPx)}`}
    >
      {gridLines.map((gridLine) => {
        return (
          <g key={gridLine.label}>
            <line
              className="usage-history-chart-grid"
              x1={gridLine.x1}
              x2={gridLine.x2}
              y1={gridLine.y}
              y2={gridLine.y}
            />
            <text
              className="usage-history-chart-grid-label"
              dominantBaseline="middle"
              textAnchor="end"
              x={gridLine.labelX}
              y={gridLine.y}
            >
              {gridLine.label}
            </text>
          </g>
        )
      })}
      {timeMarks.map((timeMark, index) => {
        const timeMarkPresentation = chartService.resolveTimeMarkPresentation({ hoveredTimeMarkIndex, index })

        return (
          <g key={index}>
            <line
              className={timeMarkPresentation.className}
              x1={timeMark.x}
              x2={timeMark.x}
              y1={timeMark.y1}
              y2={timeMark.y2}
            />
            {timeMark.isLabelled && (
              <text
                className={timeMarkPresentation.labelClassName}
                dominantBaseline="middle"
                textAnchor="middle"
                x={timeMark.x}
                y={timeMark.labelY}
              >
                {timeMark.label}
              </text>
            )}
          </g>
        )
      })}
      {plot.lines.map((line, index) => {
        return (
          <polyline
            className={chartService.resolveLineClassName({ line })}
            key={index}
            points={chartService.resolvePointsAttribute({ points: line.points })}
          />
        )
      })}
      {points.map((point, index) => {
        const pointPresentation = chartService.resolvePointPresentation({ hoveredSampleIndex, index })

        return (
          <circle
            className={pointPresentation.className}
            cx={point.x}
            cy={point.y}
            key={index}
            r={pointPresentation.radiusPx}
          />
        )
      })}
      {plot.imaginaryPoints.map((point, index) => {
        return (
          <circle
            className="usage-history-chart-point is-imaginary"
            cx={point.x}
            cy={point.y}
            key={index}
            r={pointRadiusPx}
          />
        )
      })}
      {popupPosition !== undefined && hoveredSample !== undefined && (
        <g
          className="usage-history-chart-popup"
          transform={`translate(${String(popupPosition.x)} ${String(popupPosition.y)})`}
        >
          <rect
            className="usage-history-chart-popup-box"
            height={popup.heightPx}
            rx={popup.cornerRadiusPx}
            width={popupWidthPx}
          />
          <text
            className="usage-history-chart-popup-percent"
            dominantBaseline="middle"
            ref={percentTextRef}
            x={popup.paddingPx}
            y={popup.percentLineYPx}
          >
            {percentText}
          </text>
          <text
            className="usage-history-chart-popup-time"
            dominantBaseline="middle"
            ref={sampleTimeTextRef}
            x={popup.paddingPx}
            y={popup.timeLineYPx}
          >
            {sampleTimeText}
          </text>
        </g>
      )}
      {timeMarkPopupPosition !== undefined && hoveredTimeMark !== undefined && (
        <g
          className="usage-history-chart-popup usage-history-chart-time-mark-popup"
          transform={`translate(${String(timeMarkPopupPosition.x)} ${String(timeMarkPopupPosition.y)})`}
        >
          <rect
            className="usage-history-chart-popup-box"
            height={popup.timeMarkHeightPx}
            rx={popup.cornerRadiusPx}
            width={timeMarkPopupWidthPx}
          />
          <text
            className="usage-history-chart-popup-time"
            dominantBaseline="middle"
            ref={timeMarkTextRef}
            x={popup.paddingPx}
            y={popup.timeMarkLineYPx}
          >
            {timeMarkText}
          </text>
        </g>
      )}
    </svg>
  )
}
