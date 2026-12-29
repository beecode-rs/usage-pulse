import { type ReactElement, memo } from 'react'

import { TriggerPlannerService } from '#src/renderer/src/business/service/trigger-planner-service'
import { usageActivityStatusService } from '#src/renderer/src/business/service/usage-activity-status-service'
import { usageRemoteTrackerService } from '#src/renderer/src/business/service/usage-remote-tracker-service'
import { UsageStalenessService } from '#src/renderer/src/business/service/usage-staleness-service'
import { ZaiPeakService } from '#src/renderer/src/business/service/zai-peak-service'
import { PeakIcon } from '#src/renderer/src/ui-component/icon/peak-icon'
import { ProviderIcon } from '#src/renderer/src/ui-component/provider/icon'
import { UsageDashboardRefreshButton } from '#src/renderer/src/ui-component/usage-dashboard/refresh-button'
import { UsageDashboardRefreshProgressBar } from '#src/renderer/src/ui-component/usage-dashboard/refresh-progress-bar'
import { UsageDashboardRemoteBadge } from '#src/renderer/src/ui-component/usage-dashboard/remote-badge'
import { UsageDashboardTriggerButton } from '#src/renderer/src/ui-component/usage-dashboard/trigger-button'
import { UsageDashboardUsageBar } from '#src/renderer/src/ui-component/usage-dashboard/usage-bar'
import { UsageDashboardUsageWindowBox } from '#src/renderer/src/ui-component/usage-dashboard/usage-window-box'
import { dateUtil } from '#src/renderer/src/util/date-util'
import { usageResetUtil } from '#src/renderer/src/util/usage-reset-util'
import { UsageActivityStatus } from '#src/shared/business/enum/usage-activity-status-enum'
import type { UsageWindowKindMapper } from '#src/shared/business/enum/usage-window-kind-mapper-enum'
import { type TrackerConfig } from '#src/shared/business/model/settings-model'
import { type TrackerTriggerResult } from '#src/shared/business/model/tracker-trigger-model'
import { type ProviderSnapshot } from '#src/shared/business/model/usage-model'
import { TrackerTriggerService } from '#src/shared/business/service/tracker-trigger-service'
import { usageWindowKindService } from '#src/shared/business/service/usage-window-kind-service'

export const UsageDashboardProviderUsageCard = memo(
  (props: {
    isAutoRefreshPaused: boolean
    isRefreshing: boolean
    isTriggering: boolean
    nowMs: number
    onOpenHistory: (params: { trackerId: string; windowKind: UsageWindowKindMapper }) => void
    onOpenSettings: (params: { remoteServerId?: string; trackerId: string }) => void
    onRefresh: (params: { trackerId: string }) => void
    onToggleAutoRefresh: (params: { isAutoRefreshPaused: boolean; trackerId: string }) => void
    onTrigger: (params: { trackerId: string }) => void
    providerSnapshot: ProviderSnapshot
    refreshIntervalMs?: number
    trackerConfig?: TrackerConfig
    triggerCommand: string
    triggerResult?: TrackerTriggerResult
  }): ReactElement => {
    const {
      isAutoRefreshPaused,
      isRefreshing,
      isTriggering,
      nowMs,
      onOpenHistory,
      onOpenSettings,
      onRefresh,
      onToggleAutoRefresh,
      onTrigger,
      providerSnapshot,
      refreshIntervalMs,
      trackerConfig,
      triggerCommand,
      triggerResult,
    } = props
    const usageWindows = providerSnapshot.usage ?? []
    const primaryWindow = usageWindows[0]
    const secondaryWindows = usageWindows.slice(1)
    const trackerTriggerService = new TrackerTriggerService()
    const isTriggerOk = trackerTriggerService.isOk({ triggerResult })
    const isRemote = providerSnapshot.remoteServerId !== undefined
    const triggerErrorMessage = usageRemoteTrackerService.resolveTriggerErrorMessage({
      isTriggerOk,
      providerSnapshot,
      triggerResult,
    })
    const zaiPeakService = new ZaiPeakService()
    const peakInfo = zaiPeakService.resolvePeakInfo({ nowMs, providerId: providerSnapshot.providerId })
    const peakRemainingPercent = zaiPeakService.resolvePeakRemainingPercent({
      nowMs,
      providerId: providerSnapshot.providerId,
    })
    const peakRemainingText = zaiPeakService.resolvePeakRemainingText({
      nowMs,
      providerId: providerSnapshot.providerId,
    })
    const isSnapshotStale = new UsageStalenessService().isSnapshotStale({
      nowMs,
      providerSnapshot,
      refreshIntervalMs,
    })

    const resolveHistoryWindowKind = (params: {
      usageWindow: NonNullable<ProviderSnapshot['usage']>[number]
    }): UsageWindowKindMapper | undefined => {
      const { usageWindow } = params

      if (isRemote) {
        return undefined
      }

      return usageWindowKindService.resolveKind({ label: usageWindow.label })
    }

    const resolveCardClassName = (): string => {
      const classNames = ['provider-card']

      if (peakInfo?.isPeakHour) {
        classNames.push('is-peak-hour')
      }

      if (isSnapshotStale) {
        classNames.push('is-stale')
      }

      return classNames.join(' ')
    }

    const resolvePauseButtonClassName = (): string => {
      if (isAutoRefreshPaused) {
        return 'provider-card-pause is-paused'
      }

      return 'provider-card-pause'
    }

    const resolvePauseButtonLabel = (): string => {
      if (isAutoRefreshPaused) {
        return 'Resume auto-refresh'
      }

      return 'Pause auto-refresh'
    }

    const resolveStatusText = (): string => {
      if (isAutoRefreshPaused && providerSnapshot.status === UsageActivityStatus.OK) {
        return 'Paused'
      }

      return usageActivityStatusService.resolveStatusText(providerSnapshot.status)
    }

    const resolveStatusClassName = (): string => {
      if (isAutoRefreshPaused && providerSnapshot.status === UsageActivityStatus.OK) {
        return 'provider-card-status provider-card-status-paused'
      }

      return `provider-card-status provider-card-status-${providerSnapshot.status.toLowerCase()}`
    }

    const renderPauseIcon = (): ReactElement => {
      if (isAutoRefreshPaused) {
        return (
          <svg fill="none" height="15" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" width="15">
            <polygon points="6 4 20 12 6 20 6 4" />
          </svg>
        )
      }

      return (
        <svg fill="none" height="15" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" width="15">
          <line x1="9" x2="9" y1="5" y2="19" />
          <line x1="15" x2="15" y1="5" y2="19" />
        </svg>
      )
    }

    const resolvePendingMessage = (): string => {
      if (isAutoRefreshPaused) {
        return 'Auto-refresh is paused. Refresh to load usage.'
      }

      return 'Loading usage…'
    }

    const renderPeakProgressBar = (params: { percent: number }): ReactElement => {
      const { percent } = params

      return (
        <div
          aria-label="Time remaining in z.ai peak hours"
          aria-valuemax={100}
          aria-valuemin={0}
          aria-valuenow={Math.round(percent)}
          className="provider-card-peak-progress-track"
          role="meter"
        >
          <div className="provider-card-peak-progress-fill" style={{ width: `${String(percent)}%` }} />
        </div>
      )
    }

    const renderPeakBanner = (): ReactElement | undefined => {
      if (peakInfo === undefined) {
        return undefined
      }

      const tooltipText = [
        'Premium models are billed at 3× credits during peak hours and 1× off-peak.',
        'Peak hours are weekdays 14:00–18:00 (UTC+8).',
        `Your local peak window: ${peakInfo.peakWindowText}.`,
      ].join('\n')

      if (peakInfo.isPeakHour) {
        return (
          <div aria-label={tooltipText} className="provider-card-peak-banner is-peak-active" data-tooltip={tooltipText}>
            <PeakIcon />
            <span>3× peak ends in {peakRemainingText ?? 'under 1m'}</span>
            {renderPeakProgressBar({ percent: peakRemainingPercent ?? 0 })}
          </div>
        )
      }

      return (
        <div aria-label={tooltipText} className="provider-card-peak-banner" data-tooltip={tooltipText}>
          <PeakIcon />
          <span>Peak hours {peakInfo.peakWindowText} your time</span>
        </div>
      )
    }

    const renderLastFetchedItem = (): ReactElement | undefined => {
      if (providerSnapshot.fetchedAt === undefined) {
        return undefined
      }

      const tooltipText = `Last fetched at ${dateUtil.formatDateTime(providerSnapshot.fetchedAt)}`

      if (isSnapshotStale) {
        return (
          <span aria-label={tooltipText} className="provider-card-footer-item is-stale" data-tooltip={tooltipText}>
            <svg
              fill="none"
              height="13"
              stroke="currentColor"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="2"
              viewBox="0 0 24 24"
              width="13"
            >
              <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
              <line x1="12" x2="12" y1="9" y2="13" />
              <line x1="12" x2="12.01" y1="17" y2="17" />
            </svg>
            Stale
          </span>
        )
      }

      return (
        <span aria-label={tooltipText} className="provider-card-footer-item" data-tooltip={tooltipText}>
          <svg
            fill="none"
            height="13"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="2"
            viewBox="0 0 24 24"
            width="13"
          >
            <circle cx="12" cy="12" r="10" />
            <polyline points="12 6 12 12 16 14" />
          </svg>
          {dateUtil.formatHourMinute(providerSnapshot.fetchedAt)}
        </span>
      )
    }

    const renderIntervalItem = (): ReactElement | undefined => {
      if (refreshIntervalMs === undefined) {
        return undefined
      }

      const intervalText = dateUtil.formatDuration(refreshIntervalMs)

      const resolveIntervalTooltipText = (): string => {
        if (isAutoRefreshPaused) {
          return `Refresh interval ${intervalText} — auto-refresh paused`
        }

        if (trackerConfig === undefined) {
          return `Auto-refreshes every ${intervalText}`
        }

        const triggerPlannerService = new TriggerPlannerService()
        const workHoursText = `${triggerPlannerService.formatDayMs({ dayMs: trackerConfig.workHoursStartMs })} to ${triggerPlannerService.formatDayMs({ dayMs: trackerConfig.workHoursEndMs })}`
        const workHoursIntervalText = dateUtil.formatDuration(trackerConfig.workHoursRefreshIntervalMs)
        const offHoursIntervalText = dateUtil.formatDuration(trackerConfig.offHoursRefreshIntervalMs)

        return `Auto-refreshes every ${workHoursIntervalText} during work hours (${workHoursText} local time) and every ${offHoursIntervalText} outside them`
      }

      const tooltipText = resolveIntervalTooltipText()

      return (
        <span aria-label={tooltipText} className="provider-card-footer-item is-pushed-right" data-tooltip={tooltipText}>
          <svg
            fill="none"
            height="13"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="2"
            viewBox="0 0 24 24"
            width="13"
          >
            <polyline points="17 1 21 5 17 9" />
            <path d="M3 11V9a4 4 0 0 1 4-4h14" />
            <polyline points="7 23 3 19 7 15" />
            <path d="M21 13v2a4 4 0 0 1-4 4H3" />
          </svg>
          {intervalText}
        </span>
      )
    }

    const pauseButtonLabel = resolvePauseButtonLabel()
    const settingsButtonLabel = isRemote ? 'Remote desktop settings' : 'Tracker settings'
    const footerItems = [renderLastFetchedItem(), renderIntervalItem()].filter((item): item is ReactElement => {
      return item !== undefined
    })
    const isRefreshProgressBarVisible =
      !isAutoRefreshPaused &&
      providerSnapshot.nextRefreshAt !== undefined &&
      refreshIntervalMs !== undefined &&
      refreshIntervalMs > 0
    const hasFooterContent = footerItems.length > 0 || isRefreshProgressBarVisible

    return (
      <div className="provider-card-wrap">
        {renderPeakBanner()}
        <section className={resolveCardClassName()}>
          <header className="provider-card-header">
            <div className="provider-card-heading">
              <ProviderIcon providerId={providerSnapshot.providerId} />
              <h2 className="provider-card-title">{providerSnapshot.trackerName}</h2>
              {isRemote && <UsageDashboardRemoteBadge remoteServerName={providerSnapshot.remoteServerName ?? ''} />}
            </div>
            <div className="provider-card-actions">
              <span className={resolveStatusClassName()}>{resolveStatusText()}</span>
              <button
                aria-label={pauseButtonLabel}
                className={resolvePauseButtonClassName()}
                onClick={() => {
                  onToggleAutoRefresh({ isAutoRefreshPaused, trackerId: providerSnapshot.trackerId })
                }}
                title={pauseButtonLabel}
                type="button"
              >
                {renderPauseIcon()}
              </button>
              <UsageDashboardTriggerButton
                command={triggerCommand}
                isOk={isTriggerOk}
                isTriggering={isTriggering}
                onClick={() => {
                  onTrigger({ trackerId: providerSnapshot.trackerId })
                }}
              />
              <UsageDashboardRefreshButton
                isRefreshing={isRefreshing}
                label="Refresh tracker"
                onClick={() => {
                  onRefresh({ trackerId: providerSnapshot.trackerId })
                }}
              />
              <button
                aria-label={settingsButtonLabel}
                className="provider-card-gear"
                onClick={() => {
                  onOpenSettings({
                    remoteServerId: providerSnapshot.remoteServerId,
                    trackerId: providerSnapshot.trackerId,
                  })
                }}
                title={settingsButtonLabel}
                type="button"
              >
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
                  <circle cx="12" cy="12" r="3" />
                  <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
                </svg>
              </button>
            </div>
          </header>
          {triggerErrorMessage !== '' && (
            <p
              className="provider-card-message provider-card-message-error provider-card-trigger-error"
              title={triggerErrorMessage}
            >
              {triggerErrorMessage}
            </p>
          )}
          {providerSnapshot.status === UsageActivityStatus.OK && primaryWindow !== undefined && (
            <div className="provider-card-body">
              <UsageDashboardUsageWindowBox
                onOpenHistory={({ windowKind }) => {
                  onOpenHistory({ trackerId: providerSnapshot.trackerId, windowKind })
                }}
                resetAt={primaryWindow.resetAt}
                title={primaryWindow.label}
                totalAmount={primaryWindow.totalAmount}
                usedAmount={primaryWindow.usedAmount}
                usedPercent={primaryWindow.usedPercent}
                windowKind={resolveHistoryWindowKind({ usageWindow: primaryWindow })}
                windowMs={primaryWindow.windowMs ?? usageResetUtil.fiveHourWindowMs}
              />
              <div className="provider-card-windows">
                {secondaryWindows.map((usageWindow) => {
                  if (usageWindow.windowMs !== undefined) {
                    return (
                      <UsageDashboardUsageWindowBox
                        key={usageWindow.label}
                        onOpenHistory={({ windowKind }) => {
                          onOpenHistory({ trackerId: providerSnapshot.trackerId, windowKind })
                        }}
                        resetAt={usageWindow.resetAt}
                        title={usageWindow.label}
                        totalAmount={usageWindow.totalAmount}
                        usedAmount={usageWindow.usedAmount}
                        usedPercent={usageWindow.usedPercent}
                        windowKind={resolveHistoryWindowKind({ usageWindow })}
                        windowMs={usageWindow.windowMs}
                      />
                    )
                  }

                  return (
                    <UsageDashboardUsageBar
                      key={usageWindow.label}
                      label={usageWindow.label}
                      onOpenHistory={({ windowKind }) => {
                        onOpenHistory({ trackerId: providerSnapshot.trackerId, windowKind })
                      }}
                      percent={usageWindow.usedPercent}
                      windowKind={resolveHistoryWindowKind({ usageWindow })}
                    />
                  )
                })}
              </div>
            </div>
          )}
          {providerSnapshot.status === UsageActivityStatus.PENDING && (
            <p className="provider-card-message">{resolvePendingMessage()}</p>
          )}
          {providerSnapshot.status === UsageActivityStatus.UNCONFIGURED && (
            <p className="provider-card-message">
              {isRemote
                ? 'Add an access token for this tracker on the remote desktop to track usage.'
                : 'Add an access token in this tracker\u2019s settings to track usage.'}
            </p>
          )}
          {providerSnapshot.status === UsageActivityStatus.ERROR && (
            <p className="provider-card-message provider-card-message-error">{providerSnapshot.errorMessage}</p>
          )}
          {providerSnapshot.status === UsageActivityStatus.OK && primaryWindow === undefined && (
            <p className="provider-card-message">No usage windows returned.</p>
          )}
          {hasFooterContent && (
            <footer className="provider-card-footer">
              {footerItems.length > 0 && <div className="provider-card-footer-meta">{footerItems}</div>}
              {isRefreshProgressBarVisible && (
                <UsageDashboardRefreshProgressBar
                  isAutoRefreshPaused={isAutoRefreshPaused}
                  nextRefreshAt={providerSnapshot.nextRefreshAt}
                  refreshIntervalMs={refreshIntervalMs}
                />
              )}
            </footer>
          )}
        </section>
      </div>
    )
  },
)
