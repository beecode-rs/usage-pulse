import type { ReactElement } from 'react'

import { trackerAccessTokenSourceService } from '#src/renderer/src/business/service/tracker-access-token-source-service'
import { TrackerRefreshIntervalField } from '#src/renderer/src/ui-component/tracker/refresh-interval-field'
import { TrackerWorkHoursField } from '#src/renderer/src/ui-component/tracker/work-hours-field'
import { ClaudeAccessTokenSource } from '#src/shared/business/enum/claude-access-token-source-enum'
import type { OS } from '#src/shared/business/enum/os-enum'
import { ProviderIdMapper } from '#src/shared/business/enum/provider-id-mapper-enum'
import type { TrackerConfig } from '#src/shared/business/model/settings-model'
import { TrackerTriggerService } from '#src/shared/business/service/tracker-trigger-service'
import { constant } from '#src/shared/util/constant'

export const TrackerConfigFields = (props: {
  config: TrackerConfig
  onChange: (config: TrackerConfig) => void
  osPlatform: OS
}): ReactElement => {
  const { config, onChange, osPlatform } = props
  const catalogEntry = constant.providerCatalog.find((entry) => {
    return entry.id === config.providerId
  })
  const providerDisplayName = catalogEntry?.name ?? config.providerId
  const { defaultModel: defaultTriggerModel, defaultPrompt: defaultTriggerPrompt } =
    constant.trackerTrigger.defaultsByProviderId[config.providerId]
  const triggerCommand = new TrackerTriggerService().resolveCommand({ tracker: config })
  const { selectedAccessTokenSource, systemAccessTokenOption } = trackerAccessTokenSourceService.resolveSelection({
    config,
    osPlatform,
  })

  return (
    <>
      <label className="settings-field">
        <span className="settings-field-label">Display name</span>
        <input
          className="settings-field-input"
          onChange={(event) => {
            onChange({ ...config, name: event.target.value })
          }}
          placeholder={providerDisplayName}
          type="text"
          value={config.name}
        />
      </label>
      {config.providerId === ProviderIdMapper.CLAUDE && (
        <div className="settings-field">
          <span className="settings-field-label">Access token</span>
          <div className="settings-access-token-source-row">
            <label className="settings-access-token-source-option">
              <input
                checked={selectedAccessTokenSource === ClaudeAccessTokenSource.MANUAL}
                name={`claude-access-token-source-${config.id}`}
                onChange={() => {
                  onChange({ ...config, accessTokenSource: ClaudeAccessTokenSource.MANUAL })
                }}
                type="radio"
              />
              Enter manually
            </label>
            {systemAccessTokenOption !== undefined && (
              <label className="settings-access-token-source-option">
                <input
                  checked={selectedAccessTokenSource === ClaudeAccessTokenSource.SYSTEM}
                  name={`claude-access-token-source-${config.id}`}
                  onChange={() => {
                    onChange({ ...config, accessTokenSource: ClaudeAccessTokenSource.SYSTEM })
                  }}
                  type="radio"
                />
                {systemAccessTokenOption.label}
              </label>
            )}
          </div>
          {selectedAccessTokenSource === ClaudeAccessTokenSource.MANUAL && (
            <input
              className="settings-field-input"
              onChange={(event) => {
                onChange({ ...config, accessToken: event.target.value })
              }}
              placeholder="OAuth access token from claude.ai"
              type="password"
              value={config.accessToken}
            />
          )}
          {selectedAccessTokenSource === ClaudeAccessTokenSource.SYSTEM && systemAccessTokenOption !== undefined && (
            <p className="settings-hint">{systemAccessTokenOption.hint}</p>
          )}
          {selectedAccessTokenSource === ClaudeAccessTokenSource.SYSTEM && systemAccessTokenOption !== undefined && (
            <label className="settings-access-token-source-option">
              <input
                checked={config.isAccessTokenRefreshEnabled}
                onChange={(event) => {
                  onChange({ ...config, isAccessTokenRefreshEnabled: event.target.checked })
                }}
                type="checkbox"
              />
              Refresh token on 401 via the claude CLI
            </label>
          )}
          {selectedAccessTokenSource === ClaudeAccessTokenSource.SYSTEM &&
            systemAccessTokenOption !== undefined &&
            config.isAccessTokenRefreshEnabled && (
              <label className="settings-field">
                <span className="settings-field-label">Token refresh command</span>
                <input
                  className="settings-field-input"
                  onChange={(event) => {
                    onChange({ ...config, accessTokenRefreshCommand: event.target.value })
                  }}
                  placeholder={constant.claudeSystemAccessToken.cliTokenRefresh.defaultCommand}
                  type="text"
                  value={config.accessTokenRefreshCommand}
                />
                <span className="settings-hint">
                  Shell command run when the stored token is rejected (401); it must make the claude CLI refresh its
                  OAuth token. Leave on the default for a one-word prompt on the cheapest model.
                </span>
              </label>
            )}
        </div>
      )}
      {config.providerId === ProviderIdMapper.ZAI && (
        <label className="settings-field">
          <span className="settings-field-label">Access token</span>
          <input
            className="settings-field-input"
            onChange={(event) => {
              onChange({ ...config, accessToken: event.target.value })
            }}
            placeholder="ANTHROPIC_AUTH_TOKEN from your GLM coding plan"
            type="password"
            value={config.accessToken}
          />
        </label>
      )}
      <fieldset className="settings-group">
        <legend className="settings-group-title">Auto-refresh</legend>
        <TrackerWorkHoursField
          endMs={config.workHoursEndMs}
          onChange={(workHours) => {
            onChange({ ...config, ...workHours })
          }}
          startMs={config.workHoursStartMs}
        />
        <TrackerRefreshIntervalField
          hint="How often this tracker refreshes automatically during its work hours."
          label="Work hours refresh interval (minutes)"
          onChange={(workHoursRefreshIntervalMs) => {
            onChange({ ...config, workHoursRefreshIntervalMs })
          }}
          valueMs={config.workHoursRefreshIntervalMs}
        />
        <TrackerRefreshIntervalField
          hint="How often this tracker refreshes automatically outside its work hours, usually longer."
          label="Off hours refresh interval (minutes)"
          onChange={(offHoursRefreshIntervalMs) => {
            onChange({ ...config, offHoursRefreshIntervalMs })
          }}
          valueMs={config.offHoursRefreshIntervalMs}
        />
      </fieldset>
      <fieldset className="settings-group">
        <legend className="settings-group-title">Trigger</legend>
        <label className="settings-field">
          <span className="settings-field-label">Trigger prompt</span>
          <input
            className="settings-field-input"
            onChange={(event) => {
              onChange({ ...config, triggerPrompt: event.target.value })
            }}
            placeholder={defaultTriggerPrompt}
            type="text"
            value={config.triggerPrompt}
          />
          <span className="settings-hint">
            Tiny prompt the trigger button on the usage card sends, to open a fresh 5-hour usage window on demand.
          </span>
        </label>
        <label className="settings-field">
          <span className="settings-field-label">Trigger model</span>
          <input
            className="settings-field-input"
            onChange={(event) => {
              onChange({ ...config, triggerModel: event.target.value })
            }}
            placeholder={defaultTriggerModel}
            type="text"
            value={config.triggerModel}
          />
          <span className="settings-hint">
            Model that answers the trigger prompt. The default is the provider&apos;s smallest and cheapest model.
          </span>
        </label>
        <span className="settings-hint">The trigger button runs: {triggerCommand}</span>
      </fieldset>
    </>
  )
}
