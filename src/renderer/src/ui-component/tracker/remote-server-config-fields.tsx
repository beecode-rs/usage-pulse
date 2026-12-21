import { type ReactElement, useState } from 'react'

import { remoteServerClientService } from '#src/renderer/src/business/service/remote-server-client-service'
import { type RemoteServerConfig } from '#src/shared/business/model/settings-model'
import { constant } from '#src/shared/util/constant'
import { errorUtil } from '#src/shared/util/error-util'

const resolveTestMessageClassName = (hasError: boolean): string => {
  if (hasError) {
    return 'remote-server-test-message is-error'
  }

  return 'remote-server-test-message'
}

export const TrackerRemoteServerConfigFields = (props: {
  config: RemoteServerConfig
  onChange: (config: RemoteServerConfig) => void
}): ReactElement => {
  const { config, onChange } = props
  const [isTesting, setIsTesting] = useState(false)
  const [testMessage, setTestMessage] = useState('')
  const [hasTestError, setHasTestError] = useState(false)

  const handleTest = async (): Promise<void> => {
    setIsTesting(true)
    setTestMessage('')

    try {
      const appVersion = await remoteServerClientService.testConnection({
        host: config.host,
        port: config.port,
        token: config.token,
      })

      setTestMessage(`Connected to Usage Pulse ${appVersion}.`)
      setHasTestError(false)
    } catch (error) {
      setTestMessage(errorUtil.resolveMessage(error))
      setHasTestError(true)
    } finally {
      setIsTesting(false)
    }
  }

  return (
    <>
      <label className="settings-field">
        <span className="settings-field-label">Name</span>
        <input
          className="settings-field-input"
          onChange={(event) => {
            onChange({ ...config, name: event.target.value })
          }}
          placeholder="work-mac"
          type="text"
          value={config.name}
        />
        <span className="settings-hint">Unique name, appended to every tracker read from this desktop.</span>
      </label>
      <label className="settings-field">
        <span className="settings-field-label">Host or IP</span>
        <input
          className="settings-field-input"
          onChange={(event) => {
            onChange({ ...config, host: event.target.value })
          }}
          placeholder="192.168.1.20"
          type="text"
          value={config.host}
        />
      </label>
      <label className="settings-field">
        <span className="settings-field-label">Port</span>
        <input
          className="settings-field-input"
          max={constant.mobileServer.maxPort}
          min={1}
          onChange={(event) => {
            onChange({ ...config, port: Number(event.target.value) })
          }}
          type="number"
          value={String(config.port)}
        />
      </label>
      <label className="settings-field">
        <span className="settings-field-label">Access key</span>
        <input
          className="settings-field-input"
          onChange={(event) => {
            onChange({ ...config, token: event.target.value })
          }}
          type="password"
          value={config.token}
        />
        <span className="settings-hint">
          The pairing token from the Mobile page of the remote desktop. Its mobile server must be enabled.
        </span>
      </label>
      {testMessage !== '' && <p className={resolveTestMessageClassName(hasTestError)}>{testMessage}</p>}
      <button
        className="button"
        disabled={isTesting}
        onClick={() => {
          void handleTest()
        }}
        type="button"
      >
        Test connection
      </button>
    </>
  )
}
