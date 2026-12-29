import type { ReactElement } from 'react'

import { ChartIcon } from '#src/renderer/src/ui-component/icon/chart-icon'
import { constant } from '#src/renderer/src/util/constant'

export const UsageDashboardHistoryButton = (props: { label: string; onClick: () => void }): ReactElement => {
  const { label, onClick } = props

  return (
    <button
      aria-label={`Show ${label} history`}
      className="usage-dashboard-history-button"
      onClick={onClick}
      title="Show history"
      type="button"
    >
      <ChartIcon size={constant.icon.historySizePx} />
    </button>
  )
}
