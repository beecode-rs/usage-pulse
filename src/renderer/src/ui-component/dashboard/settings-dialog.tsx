import { type ReactElement, useEffect, useState } from 'react'

import { usageClientService } from '#src/renderer/src/business/service/usage-client-service'
import { SettingsModel } from '#src/shared/business/model/settings-model'
import { constant } from '#src/shared/util/constant'
import { errorUtil } from '#src/shared/util/error-util'

export const DashboardSettingsDialog = (props: { onClose: () => void; onSaved: () => void }): ReactElement => {
  const { onClose, onSaved } = props
  const [settings, setSettings] = useState<SettingsModel | undefined>(undefined)
  const [idleGroupAfterMs, setIdleGroupAfterMs] = useState<number>(constant.dashboardIdleGroup.defaultMs)
  const [isSaving, setIsSaving] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')

  useEffect(() => {
    const loadSettings = async (): Promise<void> => {
      const loadedSettings = await usageClientService.getSettings()

      setSettings(loadedSettings)
      setIdleGroupAfterMs(loadedSettings.dashboardIdleGroupAfterMs)
    }

    void loadSettings()
  }, [])

  const handleSave = async (): Promise<void> => {
    if (settings === undefined) {
      return
    }

    setIsSaving(true)
    setErrorMessage('')

    try {
      await usageClientService.saveSettings({
        settings: new SettingsModel({ settings: { ...settings, dashboardIdleGroupAfterMs: idleGroupAfterMs } }),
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

  if (settings === undefined) {
    return (
      <div className="settings-overlay">
        <section className="settings-panel">
          <p className="provider-card-message">Loading settings…</p>
        </section>
      </div>
    )
  }

  return (
    <div className="settings-overlay">
      <section className="settings-panel">
        <header className="settings-panel-header">
          <h2 className="settings-panel-title">Dashboard settings</h2>
          <button aria-label="Close" className="sessions-close-button" onClick={onClose} title="Close" type="button">
            <svg
              fill="none"
              height="15"
              stroke="currentColor"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="2"
              viewBox="0 0 24 24"
              width="15"
            >
              <path d="M18 6 6 18" />
              <path d="m6 6 12 12" />
            </svg>
          </button>
        </header>
        <label className="settings-field">
          <span className="settings-field-label">Group idle sessions after (minutes)</span>
          <input
            className="settings-field-input"
            max={constant.dashboardIdleGroup.maxMs / 60_000}
            min={constant.dashboardIdleGroup.minMs / 60_000}
            onChange={(event) => {
              const minutes = Number.parseInt(event.target.value, 10)

              if (!Number.isFinite(minutes)) {
                return
              }

              setIdleGroupAfterMs(
                Math.min(
                  Math.max(minutes * 60_000, constant.dashboardIdleGroup.minMs),
                  constant.dashboardIdleGroup.maxMs,
                ),
              )
            }}
            type="number"
            value={idleGroupAfterMs / 60_000}
          />
          <span className="settings-hint">
            Sessions that have been idle for at least this long are folded into one collapsible group at the bottom of
            the dashboard. Between {String(constant.dashboardIdleGroup.minMs / 60_000)} and{' '}
            {String(constant.dashboardIdleGroup.maxMs / 60_000)} minutes; 0 folds every idle session immediately.
          </span>
        </label>
        {errorMessage !== '' && <p className="settings-error">{errorMessage}</p>}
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
      </section>
    </div>
  )
}
