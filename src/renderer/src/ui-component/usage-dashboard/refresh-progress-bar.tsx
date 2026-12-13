import type { ReactElement } from 'react'

export const UsageDashboardRefreshProgressBar = (props: { ariaLabel?: string; percent: number }): ReactElement => {
  const { ariaLabel, percent } = props
  const resolvedAriaLabel = ariaLabel ?? 'Time until next auto-refresh'

  return (
    <div
      aria-label={resolvedAriaLabel}
      aria-valuemax={100}
      aria-valuemin={0}
      aria-valuenow={Math.round(percent)}
      className="provider-card-progress-track"
      role="meter"
    >
      <div className="provider-card-progress-fill" style={{ width: `${String(percent)}%` }} />
    </div>
  )
}
