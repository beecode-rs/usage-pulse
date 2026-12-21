import { type ReactElement, useEffect, useState } from 'react'

import { remoteServerValidationService } from '#src/renderer/src/business/service/remote-server-validation-service'
import { usageClientService } from '#src/renderer/src/business/service/usage-client-service'
import { TrackerRemoteServerConfigFields } from '#src/renderer/src/ui-component/tracker/remote-server-config-fields'
import { type RemoteServerConfig, SettingsModel } from '#src/shared/business/model/settings-model'
import { errorUtil } from '#src/shared/util/error-util'

export const TrackerRemoteServerSettingsDialog = (props: {
  onClose: () => void
  onSaved: () => void
  remoteServerId: string
}): ReactElement => {
  const { onClose, onSaved, remoteServerId } = props
  const [settings, setSettings] = useState<SettingsModel | undefined>(undefined)
  const [server, setServer] = useState<RemoteServerConfig | undefined>(undefined)
  const [isSaving, setIsSaving] = useState(false)
  const [isConfirmingRemove, setIsConfirmingRemove] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')

  useEffect(() => {
    const loadSettings = async (): Promise<void> => {
      const loadedSettings = await usageClientService.getSettings()
      const loadedServer = loadedSettings.remoteServers.find((remoteServer) => {
        return remoteServer.id === remoteServerId
      })

      setSettings(loadedSettings)
      setServer(loadedServer)
    }

    void loadSettings()
  }, [remoteServerId])

  const persistRemoteServers = async (params: { remoteServers: RemoteServerConfig[] }): Promise<boolean> => {
    const { remoteServers } = params

    if (settings === undefined) {
      return false
    }

    setIsSaving(true)
    setErrorMessage('')

    try {
      await usageClientService.saveSettings({
        settings: new SettingsModel({ settings: { ...settings, remoteServers } }),
      })
    } catch (error) {
      setErrorMessage(errorUtil.resolveMessage(error))
      setIsSaving(false)

      return false
    }

    setIsSaving(false)
    onSaved()
    onClose()

    return true
  }

  const handleSave = async (): Promise<void> => {
    if (settings === undefined || server === undefined) {
      return
    }

    const validationError = remoteServerValidationService.resolveValidationError({
      otherServers: settings.remoteServers,
      server,
    })

    if (validationError !== undefined) {
      setErrorMessage(validationError)

      return
    }

    const normalizedServer = remoteServerValidationService.normalize({ server })

    await persistRemoteServers({
      remoteServers: settings.remoteServers.map((remoteServer) => {
        if (remoteServer.id === normalizedServer.id) {
          return normalizedServer
        }

        return remoteServer
      }),
    })
  }

  const handleRemove = async (): Promise<void> => {
    if (!isConfirmingRemove) {
      setIsConfirmingRemove(true)

      return
    }

    if (settings === undefined || server === undefined) {
      return
    }

    const isRemoved = await persistRemoteServers({
      remoteServers: settings.remoteServers.filter((remoteServer) => {
        return remoteServer.id !== server.id
      }),
    })

    if (!isRemoved) {
      setIsConfirmingRemove(false)
    }
  }

  if (settings === undefined) {
    return (
      <div className="settings-overlay">
        <section className="settings-panel">
          <p className="provider-card-message">Loading settings…</p>
        </section>
      </div>
    )
  }

  if (server === undefined) {
    return (
      <div className="settings-overlay">
        <section className="settings-panel">
          <header className="settings-panel-header">
            <h2 className="settings-panel-title">Remote desktop settings</h2>
            <button className="button" onClick={onClose} type="button">
              Close
            </button>
          </header>
          <p className="provider-card-message">This remote desktop no longer exists.</p>
        </section>
      </div>
    )
  }

  return (
    <div className="settings-overlay">
      <section className="settings-panel">
        <header className="settings-panel-header">
          <h2 className="settings-panel-title">Remote desktop settings</h2>
          <button className="button" onClick={onClose} type="button">
            Close
          </button>
        </header>
        <TrackerRemoteServerConfigFields config={server} onChange={setServer} />
        {errorMessage !== '' && <p className="settings-error">{errorMessage}</p>}
        <p className="settings-hint">
          Every tracker of this desktop is shown here. Tracker settings such as tokens and refresh intervals are edited
          on the remote desktop itself.
        </p>
        <button
          className="button button-primary"
          disabled={isSaving}
          onClick={() => {
            void handleSave()
          }}
          type="button"
        >
          Save
        </button>
        <div className="settings-danger-zone">
          <button
            className="button button-danger"
            disabled={isSaving}
            onClick={() => {
              void handleRemove()
            }}
            type="button"
          >
            {isConfirmingRemove ? 'Confirm remove' : 'Remove remote desktop'}
          </button>
          {isConfirmingRemove && (
            <p className="settings-hint">
              This removes the remote desktop and its access key from this app. The remote desktop is not changed.
            </p>
          )}
        </div>
      </section>
    </div>
  )
}
