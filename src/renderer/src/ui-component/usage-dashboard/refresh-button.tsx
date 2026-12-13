import type { ReactElement } from 'react'

import { RefreshIcon } from '#src/renderer/src/ui-component/icon/refresh-icon'

export const UsageDashboardRefreshButton = (props: {
  isRefreshing: boolean
  label: string
  onClick: () => void
}): ReactElement => {
  const { isRefreshing, label, onClick } = props

  const resolveClassName = (): string => {
    if (isRefreshing) {
      return 'provider-card-refresh is-refreshing'
    }

    return 'provider-card-refresh'
  }

  return (
    <button
      aria-label={label}
      className={resolveClassName()}
      disabled={isRefreshing}
      onClick={onClick}
      title={label}
      type="button"
    >
      <RefreshIcon />
    </button>
  )
}
