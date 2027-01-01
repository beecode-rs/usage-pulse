import { typeUtil } from '@beecode/msh-util'
import { type ReactElement, useEffect, useState } from 'react'

import { MenuStatusService } from '#src/renderer/src/business/service/menu-status-service'
import { usageActivityStatusService } from '#src/renderer/src/business/service/usage-activity-status-service'
import { usageRemoteTrackerService } from '#src/renderer/src/business/service/usage-remote-tracker-service'
import { UsageStalenessService } from '#src/renderer/src/business/service/usage-staleness-service'
import { UsageWindowService } from '#src/renderer/src/business/service/usage-window-service'
import { ZaiPeakService } from '#src/renderer/src/business/service/zai-peak-service'
import { PeakIcon } from '#src/renderer/src/ui-component/icon/peak-icon'
import { ProviderIcon } from '#src/renderer/src/ui-component/provider/icon'
import { UsageDashboardRefreshButton } from '#src/renderer/src/ui-component/usage-dashboard/refresh-button'
import { UsageDashboardRefreshProgressBar } from '#src/renderer/src/ui-component/usage-dashboard/refresh-progress-bar'
import { UsageDashboardRemoteBadge } from '#src/renderer/src/ui-component/usage-dashboard/remote-badge'
import { UsageDashboardTriggerButton } from '#src/renderer/src/ui-component/usage-dashboard/trigger-button'
import { UsageDashboardUsageBar } from '#src/renderer/src/ui-component/usage-dashboard/usage-bar'
import { UsageDashboardWindowToggleButton } from '#src/renderer/src/ui-component/usage-dashboard/window-toggle-button'
import { constant } from '#src/renderer/src/util/constant'
import { dateUtil } from '#src/renderer/src/util/date-util'
import { UsagePaceUtil } from '#src/renderer/src/util/usage-pace-util'
import { usageResetUtil } from '#src/renderer/src/util/usage-reset-util'
import { usageWindowUtil } from '#src/renderer/src/util/usage-window-util'
import { UsageActivityStatus } from '#src/shared/business/enum/usage-activity-status-enum'
import type { UsageWindowKindMapper } from '#src/shared/business/enum/usage-window-kind-mapper-enum'
import { type TrackerTriggerResult } from '#src/shared/business/model/tracker-trigger-model'
import { type ProviderSnapshot } from '#src/shared/business/model/usage-model'
import { TrackerTriggerService } from '#src/shared/business/service/tracker-trigger-service'
import { usageWindowKindService } from '#src/shared/business/service/usage-window-kind-service'

const resolveStatusMessage = (params: { providerSnapshot: ProviderSnapshot }): string => {
  const { providerSnapshot } = params
  switch (providerSnapshot.status) {
    case UsageActivityStatus.ERROR: {
      return providerSnapshot.errorMessage ?? usageActivityStatusService.resolveStatusText(UsageActivityStatus.ERROR)
    }

    case UsageActivityStatus.PENDING: {
      return 'Loading usage…'
    }

    case UsageActivityStatus.OK: {
      return 'No usage windows returned.'
    }

    case UsageActivityStatus.UNCONFIGURED: {
      return 'Add an access token to track usage.'
    }

    default: {
      throw typeUtil.exhaustiveError('unsupported usage activity status [status]', providerSnapshot.status)
    }
  }
}

export const DashboardUsageBox = (props: {
  isAutoRefreshPaused: boolean
  isRefreshing: boolean
  isTriggering: boolean
  onOpenHistory: (params: { windowKind: UsageWindowKindMapper }) => void
  onRefresh: () => void
  onTrigger: () => void
  providerSnapshot: ProviderSnapshot
  refreshIntervalMs?: number
  triggerCommand: string
  triggerResult?: TrackerTriggerResult
}): ReactElement => {
  const {
    isAutoRefreshPaused,
    isRefreshing,
    isTriggering,
    onOpenHistory,
    onRefresh,
    onTrigger,
    providerSnapshot,
    refreshIntervalMs,
    triggerCommand,
    triggerResult,
  } = props
  const [isQuotaSelected, setIsQuotaSelected] = useState(false)
  const [now, setNow] = useState((): number => {
    return Date.now()
  })

  useEffect(() => {
    const intervalId = setInterval(() => {
      setNow(Date.now())
    }, constant.ui.nowTickIntervalMs)

    return () => {
      clearInterval(intervalId)
    }
  }, [])

  const windowPanes = new UsageWindowService().resolveWindowPanes({
    isQuotaSelected,
    usageWindows: providerSnapshot.usage ?? [],
  })
  const { hasBothPanes, quotaWindows, sessionWindows, visibleWindows } = windowPanes
  const selectedWindow = visibleWindows[0]
  const trackerTriggerService = new TrackerTriggerService()
  const isTriggerOk = trackerTriggerService.isOk({ triggerResult })
  const triggerErrorMessage = usageRemoteTrackerService.resolveTriggerErrorMessage({
    isTriggerOk,
    providerSnapshot,
    triggerResult,
  })
  const zaiPeakService = new ZaiPeakService()
  const peakInfo = zaiPeakService.resolvePeakInfo({ nowMs: now, providerId: providerSnapshot.providerId })
  const peakRemainingPercent = zaiPeakService.resolvePeakRemainingPercent({
    nowMs: now,
    providerId: providerSnapshot.providerId,
  })
  const peakRemainingText = zaiPeakService.resolvePeakRemainingText({
    nowMs: now,
    providerId: providerSnapshot.providerId,
  })

  const isWindowWarning = new MenuStatusService().isWindowWarning({
    now,
    resetAt: selectedWindow?.resetAt,
    usedPercent: selectedWindow?.usedPercent ?? 0,
    windowMs: selectedWindow?.windowMs ?? usageResetUtil.fiveHourWindowMs,
  })
  const isSnapshotStale = new UsageStalenessService().isSnapshotStale({
    nowMs: now,
    providerSnapshot,
    refreshIntervalMs,
  })

  const resolveBoxClassName = (): string => {
    const classNames = ['dashboard-usage-box']

    if (peakInfo?.isPeakHour) {
      classNames.push('is-peak-hour')
    }

    if (isWindowWarning) {
      classNames.push('is-warning')
    }

    if (isSnapshotStale) {
      classNames.push('is-stale')
    }

    return classNames.join(' ')
  }

  const renderPeakPill = (): ReactElement | undefined => {
    if (!peakInfo?.isPeakHour) {
      return undefined
    }

    const tooltipText = [
      `3× peak ends in ${peakRemainingText ?? 'under 1m'}.`,
      'Premium models are billed at 3× credits during peak hours and 1× off-peak.',
      `Peak hours are weekdays 14:00–18:00 (UTC+8) — ${peakInfo.peakWindowText} your time.`,
    ].join('\n')

    return (
      <span
        aria-label={tooltipText}
        aria-valuemax={100}
        aria-valuemin={0}
        aria-valuenow={Math.round(peakRemainingPercent ?? 0)}
        className="dashboard-peak-pill"
        data-tooltip={tooltipText}
        role="meter"
      >
        <span
          aria-hidden="true"
          className="dashboard-peak-pill-fill"
          style={{ width: `${String(peakRemainingPercent ?? 0)}%` }}
        />
        <PeakIcon />
        <span className="dashboard-peak-pill-text">{peakRemainingText ?? 'under 1m'}</span>
      </span>
    )
  }

  const resolveStaleTooltipText = (): string => {
    if (providerSnapshot.fetchedAt === undefined) {
      return 'Usage data is stale — older than the tracker refresh interval.'
    }

    return `Usage data is stale — last fetched ${dateUtil.formatDateTime(providerSnapshot.fetchedAt)}, older than the tracker refresh interval.`
  }

  const renderStalePill = (): ReactElement | undefined => {
    if (!isSnapshotStale) {
      return undefined
    }

    const tooltipText = resolveStaleTooltipText()

    return (
      <span aria-label={tooltipText} className="dashboard-stale-pill" data-tooltip={tooltipText}>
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

  const renderResetBar = (params: { paceFillColor?: string; windowMs: number }): ReactElement => {
    const { paceFillColor, windowMs } = params
    const resetAt = selectedWindow?.resetAt

    if (resetAt === undefined) {
      return (
        <UsageDashboardUsageBar
          ariaLabel={`${providerSnapshot.trackerName} reset inactive`}
          label="Reset"
          percent={0}
          valueText="no active window"
        />
      )
    }

    const remainingMs = usageResetUtil.resolveRemainingMs({ now, resetAt })

    return (
      <UsageDashboardUsageBar
        ariaLabel={`time until ${providerSnapshot.trackerName} reset`}
        fillAnchor="right"
        fillColor={paceFillColor}
        label="Reset"
        percent={usageResetUtil.resolveRemainingPercent({ remainingMs, windowMs })}
        valueText={usageResetUtil.resolveRemainingText({ remainingMs })}
        valueTooltip={`Resets at ${dateUtil.formatDateTime(resetAt)}`}
      />
    )
  }

  const renderBars = (): ReactElement | undefined => {
    if (providerSnapshot.status !== UsageActivityStatus.OK || selectedWindow === undefined) {
      return undefined
    }

    const windowMs = selectedWindow.windowMs ?? usageResetUtil.fiveHourWindowMs
    const paceFillColor = new UsagePaceUtil().resolvePaceColor({
      now,
      resetAt: selectedWindow.resetAt,
      usedPercent: selectedWindow.usedPercent,
      windowMs,
    })

    return (
      <div className="dashboard-box-bars">
        <UsageDashboardUsageBar
          ariaLabel={`${providerSnapshot.trackerName} usage`}
          fillColor={paceFillColor}
          label="Usage"
          onOpenHistory={onOpenHistory}
          percent={selectedWindow.usedPercent}
          valueText={usageWindowUtil.resolveValueText({
            totalAmount: selectedWindow.totalAmount,
            usedAmount: selectedWindow.usedAmount,
            usedPercent: selectedWindow.usedPercent,
          })}
          windowKind={usageWindowKindService.resolveKind({ label: selectedWindow.label })}
        />
        {renderResetBar({ paceFillColor, windowMs })}
      </div>
    )
  }

  const renderBody = (): ReactElement => {
    const bars = renderBars()

    if (bars === undefined) {
      return <p className="dashboard-usage-box-message">{resolveStatusMessage({ providerSnapshot })}</p>
    }

    return bars
  }

  const refreshButtonLabel = `Refresh ${providerSnapshot.trackerName}`

  return (
    <section className={resolveBoxClassName()}>
      <header className="dashboard-usage-box-header">
        <div className="dashboard-usage-box-heading">
          <ProviderIcon providerId={providerSnapshot.providerId} size={constant.icon.providerDashboardSizePx} />
          <h2 className="dashboard-usage-box-title">{providerSnapshot.trackerName}</h2>
          {providerSnapshot.remoteServerId !== undefined && (
            <UsageDashboardRemoteBadge remoteServerName={providerSnapshot.remoteServerName ?? ''} />
          )}
          {renderStalePill()}
          {renderPeakPill()}
        </div>
        <div className="dashboard-usage-box-header-actions">
          {selectedWindow !== undefined && <span className="dashboard-usage-box-window">{selectedWindow.label}</span>}
          {hasBothPanes && (
            <UsageDashboardWindowToggleButton
              isQuotaSelected={isQuotaSelected}
              onClick={() => {
                setIsQuotaSelected(!isQuotaSelected)
              }}
              quotaOptionLabel={quotaWindows[0]?.label ?? ''}
              sessionOptionLabel={sessionWindows[0]?.label ?? ''}
            />
          )}
          <UsageDashboardTriggerButton
            command={triggerCommand}
            isOk={isTriggerOk}
            isTriggering={isTriggering}
            onClick={onTrigger}
          />
          <UsageDashboardRefreshButton isRefreshing={isRefreshing} label={refreshButtonLabel} onClick={onRefresh} />
        </div>
      </header>
      {triggerErrorMessage !== '' && (
        <p
          className="dashboard-usage-box-message provider-card-message-error provider-card-trigger-error"
          title={triggerErrorMessage}
        >
          {triggerErrorMessage}
        </p>
      )}
      {renderBody()}
      <UsageDashboardRefreshProgressBar
        ariaLabel={`${providerSnapshot.trackerName} time until next auto-refresh`}
        isAutoRefreshPaused={isAutoRefreshPaused}
        nextRefreshAt={providerSnapshot.nextRefreshAt}
        refreshIntervalMs={refreshIntervalMs}
      />
    </section>
  )
}
