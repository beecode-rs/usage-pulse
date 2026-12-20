import type { ReactElement } from 'react'

import { RefreshIcon } from '#src/renderer/src/ui-component/icon/refresh-icon'

const resolveClassName = (params: { isRefreshing: boolean }): string => {
  const { isRefreshing } = params
  const classNames = ['session-refresh-button']

  if (isRefreshing) {
    classNames.push('is-refreshing')
  }

  return classNames.join(' ')
}

export const SessionsSessionRefreshButton = (props: {
  isRefreshing: boolean
  label: string
  onClick: () => void
}): ReactElement => {
  const { isRefreshing, label, onClick } = props

  return (
    <button
      aria-label={label}
      className={resolveClassName({ isRefreshing })}
      disabled={isRefreshing}
      onClick={onClick}
      title={label}
      type="button"
    >
      <RefreshIcon />
    </button>
  )
}
