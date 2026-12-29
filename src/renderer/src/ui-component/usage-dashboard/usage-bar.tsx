import { type CSSProperties, type ReactElement } from 'react'

import { usageSeverityService } from '#src/renderer/src/business/service/usage-severity-service'
import { UsageDashboardHistoryButton } from '#src/renderer/src/ui-component/usage-dashboard/history-button'
import type { UsageWindowKindMapper } from '#src/shared/business/enum/usage-window-kind-mapper-enum'

export const UsageDashboardUsageBar = (props: {
  ariaLabel?: string
  fillAnchor?: 'left' | 'right'
  fillColor?: string
  label: string
  onOpenHistory?: (params: { windowKind: UsageWindowKindMapper }) => void
  percent: number
  valueText?: string
  valueTooltip?: string
  windowKind?: UsageWindowKindMapper
}): ReactElement => {
  const { ariaLabel, fillAnchor, fillColor, label, onOpenHistory, percent, valueText, valueTooltip, windowKind } = props
  const clampedPercent = Math.min(Math.max(percent, 0), 100)
  const resolvedAriaLabel = ariaLabel ?? `${label} usage`
  const resolvedFillColor = fillColor ?? usageSeverityService.resolveSeverityColorVar(clampedPercent)
  const resolvedValueText = valueText ?? `${String(Math.round(clampedPercent))}%`

  const resolveFillStyle = (): CSSProperties => {
    const fillWidth = `${String(clampedPercent)}%`

    if (fillAnchor === 'right') {
      return { backgroundColor: resolvedFillColor, marginLeft: 'auto', width: fillWidth }
    }

    return { backgroundColor: resolvedFillColor, width: fillWidth }
  }

  const renderLabel = (): ReactElement => {
    if (windowKind === undefined || onOpenHistory === undefined) {
      return <span className="usage-bar-label">{label}</span>
    }

    return (
      <span className="usage-bar-label-group">
        <span className="usage-bar-label">{label}</span>
        <UsageDashboardHistoryButton
          label={label}
          onClick={() => {
            onOpenHistory({ windowKind })
          }}
        />
      </span>
    )
  }

  return (
    <div
      aria-label={resolvedAriaLabel}
      aria-valuemax={100}
      aria-valuemin={0}
      aria-valuenow={Math.round(clampedPercent)}
      className="usage-bar"
      role="meter"
    >
      <div className="usage-bar-header">
        {renderLabel()}
        <span className="usage-bar-value" data-tooltip={valueTooltip}>
          {resolvedValueText}
        </span>
      </div>
      <div className="usage-bar-track">
        <div className="usage-bar-fill" style={resolveFillStyle()} />
      </div>
    </div>
  )
}
