import type { ReactElement } from 'react'

import { GearIcon } from '#src/renderer/src/ui-component/icon/gear-icon'
import { ServerIcon } from '#src/renderer/src/ui-component/icon/server-icon'
import { RemoteServerConnectionStatus } from '#src/shared/business/enum/remote-server-connection-status-enum'
import { type RemoteServerStatus } from '#src/shared/business/model/usage-model'

const resolveStatusText = (remoteServer: RemoteServerStatus): string => {
  if (remoteServer.status === RemoteServerConnectionStatus.ERROR) {
    return 'Unreachable'
  }

  if (remoteServer.status === RemoteServerConnectionStatus.CONNECTING) {
    return 'Connecting'
  }

  return 'Connected'
}

const resolveMessage = (remoteServer: RemoteServerStatus): string => {
  if (remoteServer.status === RemoteServerConnectionStatus.ERROR) {
    return remoteServer.errorMessage ?? 'The remote desktop cannot be reached.'
  }

  if (remoteServer.status === RemoteServerConnectionStatus.CONNECTING) {
    return 'Connecting to the remote desktop…'
  }

  return 'The remote desktop has no trackers yet.'
}

export const UsageDashboardRemoteServerCard = (props: {
  onOpenSettings: () => void
  remoteServer: RemoteServerStatus
}): ReactElement => {
  const { onOpenSettings, remoteServer } = props
  const isError = remoteServer.status === RemoteServerConnectionStatus.ERROR
  const hasStaleTrackers = isError && remoteServer.providersCount > 0

  return (
    <div className="provider-card-wrap">
      <section className="provider-card">
        <header className="provider-card-header">
          <div className="provider-card-heading">
            <ServerIcon />
            <h2 className="provider-card-title">{remoteServer.name}</h2>
          </div>
          <div className="provider-card-actions">
            <span className={`provider-card-status provider-card-status-${isError ? 'error' : 'pending'}`}>
              {resolveStatusText(remoteServer)}
            </span>
            <button
              aria-label="Remote desktop settings"
              className="provider-card-gear"
              onClick={onOpenSettings}
              title="Remote desktop settings"
              type="button"
            >
              <GearIcon />
            </button>
          </div>
        </header>
        <p className={isError ? 'provider-card-message provider-card-message-error' : 'provider-card-message'}>
          {resolveMessage(remoteServer)}
        </p>
        {hasStaleTrackers && (
          <p className="provider-card-message">
            Its trackers show the last values received and retry in the background.
          </p>
        )}
      </section>
    </div>
  )
}
