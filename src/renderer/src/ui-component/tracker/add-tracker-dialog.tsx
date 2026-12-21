import { typeUtil } from '@beecode/msh-util'
import { type ReactElement, useEffect, useState } from 'react'

import { osClientService } from '#src/renderer/src/business/service/os-client-service'
import { remoteServerValidationService } from '#src/renderer/src/business/service/remote-server-validation-service'
import { usageClientService } from '#src/renderer/src/business/service/usage-client-service'
import { ServerIcon } from '#src/renderer/src/ui-component/icon/server-icon'
import { ProviderIcon } from '#src/renderer/src/ui-component/provider/icon'
import { TrackerConfigFields } from '#src/renderer/src/ui-component/tracker/config-fields'
import { TrackerRemoteServerConfigFields } from '#src/renderer/src/ui-component/tracker/remote-server-config-fields'
import { ClaudeAccessTokenSource } from '#src/shared/business/enum/claude-access-token-source-enum'
import type { OS } from '#src/shared/business/enum/os-enum'
import { ProviderIdMapper } from '#src/shared/business/enum/provider-id-mapper-enum'
import { type RemoteServerConfig, SettingsModel, type TrackerConfig } from '#src/shared/business/model/settings-model'
import { constant } from '#src/shared/util/constant'
import { errorUtil } from '#src/shared/util/error-util'

export const TrackerAddTrackerDialog = (props: { onClose: () => void; onSaved: () => void }): ReactElement => {
  const { onClose, onSaved } = props
  const [settings, setSettings] = useState<SettingsModel | undefined>(undefined)
  const [newTracker, setNewTracker] = useState<TrackerConfig | undefined>(undefined)
  const [newRemoteServer, setNewRemoteServer] = useState<RemoteServerConfig | undefined>(undefined)
  const [osPlatform, setOsPlatform] = useState<OS | undefined>(undefined)
  const [isSaving, setIsSaving] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')

  useEffect(() => {
    const loadSettings = async (): Promise<void> => {
      const loadedSettings = await usageClientService.getSettings()

      setSettings(loadedSettings)
    }

    void loadSettings()
  }, [])

  useEffect(() => {
    const loadOsPlatform = async (): Promise<void> => {
      const loadedOsPlatform = await osClientService.getPlatform()

      setOsPlatform(loadedOsPlatform)
    }

    void loadOsPlatform()
  }, [])

  const createBlankTracker = (providerId: ProviderIdMapper): TrackerConfig => {
    const { defaultModel: defaultTriggerModel, defaultPrompt: defaultTriggerPrompt } =
      constant.trackerTrigger.defaultsByProviderId[providerId]
    const catalogEntry = constant.providerCatalog.find((entry) => {
      return entry.id === providerId
    })
    const defaultRefreshSchedule = {
      offHoursRefreshIntervalMs:
        catalogEntry?.defaultOffHoursRefreshIntervalMs ?? constant.trackerRefreshInterval.minMs,
      workHoursEndMs: constant.trackerWorkHours.default.endMs,
      workHoursRefreshIntervalMs:
        catalogEntry?.defaultWorkHoursRefreshIntervalMs ?? constant.trackerRefreshInterval.minMs,
      workHoursStartMs: constant.trackerWorkHours.default.startMs,
    }

    switch (providerId) {
      case ProviderIdMapper.CLAUDE: {
        return {
          accessToken: '',
          accessTokenRefreshCommand: constant.claudeSystemAccessToken.cliTokenRefresh.defaultCommand,
          accessTokenSource: ClaudeAccessTokenSource.MANUAL,
          id: crypto.randomUUID(),
          isAccessTokenRefreshEnabled: constant.claudeSystemAccessToken.cliTokenRefresh.defaultIsEnabled,
          isAutoRefreshPaused: false,
          name: '',
          providerId: ProviderIdMapper.CLAUDE,
          ...defaultRefreshSchedule,
          triggerModel: defaultTriggerModel,
          triggerPrompt: defaultTriggerPrompt,
        }
      }

      case ProviderIdMapper.ZAI: {
        return {
          accessToken: '',
          id: crypto.randomUUID(),
          isAutoRefreshPaused: false,
          name: '',
          providerId: ProviderIdMapper.ZAI,
          ...defaultRefreshSchedule,
          triggerModel: defaultTriggerModel,
          triggerPrompt: defaultTriggerPrompt,
        }
      }

      default: {
        throw typeUtil.exhaustiveError('unsupported provider [providerId]', providerId)
      }
    }
  }

  const resolveTrackerValidationError = (tracker: TrackerConfig): string | undefined => {
    if (tracker.name.trim() === '') {
      return 'Enter a display name to add this tracker.'
    }

    if (
      tracker.providerId === ProviderIdMapper.CLAUDE &&
      tracker.accessTokenSource === ClaudeAccessTokenSource.SYSTEM
    ) {
      return undefined
    }

    if (tracker.accessToken === '') {
      return 'Enter an access token to add this tracker.'
    }

    return undefined
  }

  const handleSelectProvider = (providerId: ProviderIdMapper): void => {
    setErrorMessage('')
    setNewTracker(createBlankTracker(providerId))
  }

  const handleSelectRemoteServer = (): void => {
    setErrorMessage('')
    setNewRemoteServer({
      host: '',
      id: crypto.randomUUID(),
      name: '',
      port: constant.mobileServer.defaultPort,
      token: '',
    })
  }

  const handleAddRemoteServer = async (): Promise<void> => {
    if (settings === undefined || newRemoteServer === undefined) {
      return
    }

    const validationError = remoteServerValidationService.resolveValidationError({
      otherServers: settings.remoteServers,
      server: newRemoteServer,
    })

    if (validationError !== undefined) {
      setErrorMessage(validationError)

      return
    }

    const remoteServer = remoteServerValidationService.normalize({ server: newRemoteServer })

    setIsSaving(true)
    setErrorMessage('')

    try {
      await usageClientService.saveSettings({
        settings: new SettingsModel({
          settings: { ...settings, remoteServers: [...settings.remoteServers, remoteServer] },
        }),
      })
    } catch (error) {
      setErrorMessage(errorUtil.resolveMessage(error))
      setIsSaving(false)

      return
    }

    setIsSaving(false)
    onSaved()
    onClose()
  }

  const handleAdd = async (): Promise<void> => {
    if (settings === undefined || newTracker === undefined) {
      return
    }

    const validationError = resolveTrackerValidationError(newTracker)

    if (validationError !== undefined) {
      setErrorMessage(validationError)

      return
    }

    setIsSaving(true)
    setErrorMessage('')

    try {
      await usageClientService.saveSettings({
        settings: new SettingsModel({ settings: { ...settings, trackers: [...settings.trackers, newTracker] } }),
      })
    } catch (error) {
      setErrorMessage(errorUtil.resolveMessage(error))
      setIsSaving(false)

      return
    }

    setIsSaving(false)
    onSaved()
    onClose()
  }

  if (settings === undefined || osPlatform === undefined) {
    return (
      <div className="settings-overlay">
        <section className="settings-panel">
          <p className="provider-card-message">Loading settings…</p>
        </section>
      </div>
    )
  }

  if (newRemoteServer !== undefined) {
    return (
      <div className="settings-overlay">
        <section className="settings-panel">
          <header className="settings-panel-header">
            <h2 className="settings-panel-title">Add a remote desktop</h2>
            <button className="button" onClick={onClose} type="button">
              Close
            </button>
          </header>
          <TrackerRemoteServerConfigFields config={newRemoteServer} onChange={setNewRemoteServer} />
          {errorMessage !== '' && <p className="settings-error">{errorMessage}</p>}
          <div className="settings-dialog-actions">
            <button
              className="button"
              onClick={() => {
                setErrorMessage('')
                setNewRemoteServer(undefined)
              }}
              type="button"
            >
              Back
            </button>
            <button
              className="button button-primary"
              disabled={isSaving}
              onClick={() => {
                void handleAddRemoteServer()
              }}
              type="button"
            >
              Add remote desktop
            </button>
          </div>
        </section>
      </div>
    )
  }

  if (newTracker === undefined) {
    return (
      <div className="settings-overlay">
        <section className="settings-panel">
          <header className="settings-panel-header">
            <h2 className="settings-panel-title">Add a tracker</h2>
            <button className="button" onClick={onClose} type="button">
              Close
            </button>
          </header>
          <p className="settings-hint">Choose which provider you want to monitor.</p>
          {constant.providerCatalog.map((catalogEntry) => {
            return (
              <button
                className="provider-choice"
                key={catalogEntry.id}
                onClick={() => {
                  handleSelectProvider(catalogEntry.id)
                }}
                type="button"
              >
                <span className="provider-choice-heading">
                  <ProviderIcon providerId={catalogEntry.id} size={16} />
                  <span className="provider-choice-name">{catalogEntry.name}</span>
                </span>
                <span className="provider-choice-description">{catalogEntry.description}</span>
              </button>
            )
          })}
          <button className="provider-choice" onClick={handleSelectRemoteServer} type="button">
            <span className="provider-choice-heading">
              <ServerIcon size={16} />
              <span className="provider-choice-name">{constant.remoteServer.name}</span>
            </span>
            <span className="provider-choice-description">{constant.remoteServer.description}</span>
          </button>
        </section>
      </div>
    )
  }

  return (
    <div className="settings-overlay">
      <section className="settings-panel">
        <header className="settings-panel-header">
          <h2 className="settings-panel-title">Add a tracker</h2>
          <button className="button" onClick={onClose} type="button">
            Close
          </button>
        </header>
        <TrackerConfigFields config={newTracker} onChange={setNewTracker} osPlatform={osPlatform} />
        {errorMessage !== '' && <p className="settings-error">{errorMessage}</p>}
        <div className="settings-dialog-actions">
          <button
            className="button"
            onClick={() => {
              setErrorMessage('')
              setNewTracker(undefined)
            }}
            type="button"
          >
            Back
          </button>
          <button
            className="button button-primary"
            disabled={isSaving}
            onClick={() => {
              void handleAdd()
            }}
            type="button"
          >
            Add tracker
          </button>
        </div>
      </section>
    </div>
  )
}
