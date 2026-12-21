import type { ReactElement } from 'react'

import { ServerIcon } from '#src/renderer/src/ui-component/icon/server-icon'

export const UsageDashboardRemoteBadge = (props: { remoteServerName: string }): ReactElement => {
  const { remoteServerName } = props
  const tooltipText = `Read from the remote desktop ${remoteServerName}`

  return (
    <span aria-label={tooltipText} className="usage-remote-badge" title={tooltipText}>
      <ServerIcon size={14} />
    </span>
  )
}
