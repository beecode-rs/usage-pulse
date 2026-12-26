import type { ReactElement } from 'react'

import { SwapIcon } from '#src/renderer/src/ui-component/icon/swap-icon'

export const UsageDashboardWindowToggleButton = (props: {
  isQuotaSelected: boolean
  onClick: () => void
  quotaOptionLabel: string
  sessionOptionLabel: string
}): ReactElement => {
  const { isQuotaSelected, onClick, quotaOptionLabel, sessionOptionLabel } = props
  const label = isQuotaSelected ? `Show ${sessionOptionLabel}` : `Show ${quotaOptionLabel}`
  const className = isQuotaSelected ? 'provider-card-window-toggle is-quota-selected' : 'provider-card-window-toggle'

  return (
    <button
      aria-label={label}
      aria-pressed={isQuotaSelected}
      className={className}
      onClick={onClick}
      title={label}
      type="button"
    >
      <SwapIcon />
    </button>
  )
}
