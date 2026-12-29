import { type ReactElement, useEffect, useState } from 'react'

import { usageClientService } from '#src/renderer/src/business/service/usage-client-service'
import { usageHistoryChartService } from '#src/renderer/src/business/service/usage-history-chart-service'
import { UsageDashboardHistoryChart } from '#src/renderer/src/ui-component/usage-dashboard/history-chart'
import { dateUtil } from '#src/renderer/src/util/date-util'
import type {
  UsageHistoryGroupDetailModel,
  UsageHistorySampleModel,
  UsageHistoryTargetModel,
} from '#src/shared/business/model/usage-history-model'
import { usageWindowKindService } from '#src/shared/business/service/usage-window-kind-service'
import { errorUtil } from '#src/shared/util/error-util'

const resolveSampleCountText = (params: { samples: UsageHistorySampleModel[] }): string => {
  const { samples } = params

  if (samples.length === 1) {
    return '1 sample'
  }

  return `${String(samples.length)} samples`
}

export const UsageDashboardHistoryDialog = (props: {
  onClose: () => void
  target: UsageHistoryTargetModel
}): ReactElement => {
  const { onClose, target } = props
  const [groupIndex, setGroupIndex] = useState(0)
  const [detail, setDetail] = useState<UsageHistoryGroupDetailModel | undefined>(undefined)
  const [errorMessage, setErrorMessage] = useState('')
  const [isLoading, setIsLoading] = useState(true)
  const windowLabel = usageWindowKindService.resolveLabel({ windowKind: target.windowKind })

  useEffect(() => {
    const cancelState = { isCancelled: false }
    const loadHistory = async (): Promise<void> => {
      setIsLoading(true)
      setErrorMessage('')

      try {
        const loadedDetail = await usageClientService.getHistory({
          groupIndex,
          trackerId: target.trackerId,
          windowKind: target.windowKind,
        })

        if (!cancelState.isCancelled) {
          setDetail(loadedDetail)
        }
      } catch (error) {
        if (!cancelState.isCancelled) {
          setErrorMessage(errorUtil.resolveMessage(error))
        }
      }

      if (!cancelState.isCancelled) {
        setIsLoading(false)
      }
    }

    void loadHistory()

    return () => {
      cancelState.isCancelled = true
    }
  }, [groupIndex, target])

  const handleOlder = (): void => {
    setGroupIndex(groupIndex + 1)
  }

  const handleNewer = (): void => {
    setGroupIndex(groupIndex - 1)
  }

  const renderHeader = (): ReactElement => {
    return (
      <header className="settings-panel-header">
        <h2 className="settings-panel-title">
          {target.trackerName} {windowLabel}
        </h2>
        <button className="button" onClick={onClose} type="button">
          Close
        </button>
      </header>
    )
  }

  if (isLoading || detail === undefined) {
    return (
      <div className="settings-overlay">
        <section className="settings-panel usage-history-panel">
          {renderHeader()}
          <p className="provider-card-message">Loading history…</p>
        </section>
      </div>
    )
  }

  if (errorMessage !== '') {
    return (
      <div className="settings-overlay">
        <section className="settings-panel usage-history-panel">
          {renderHeader()}
          <p className="settings-error">{errorMessage}</p>
        </section>
      </div>
    )
  }

  if (detail.groupCount === 0) {
    return (
      <div className="settings-overlay">
        <section className="settings-panel usage-history-panel">
          {renderHeader()}
          <p className="provider-card-message">No history recorded yet</p>
        </section>
      </div>
    )
  }

  const firstSample = detail.samples[0]
  const windowStartAt = detail.group?.windowStartAt ?? firstSample?.windowStartAt ?? 0
  const windowEndAt = detail.group?.windowEndAt ?? firstSample?.windowEndAt ?? 0
  const lastSample = detail.samples[detail.samples.length - 1]
  const latestPercent = lastSample === undefined ? 0 : lastSample.usedPercent
  const peakPercent = usageHistoryChartService.resolvePeakUsedPercent({ samples: detail.samples })
  const sampleCountText = resolveSampleCountText({ samples: detail.samples })

  return (
    <div className="settings-overlay">
      <section className="settings-panel usage-history-panel">
        {renderHeader()}
        <div className="usage-history-nav">
          <button
            className="button"
            disabled={groupIndex + 1 === detail.groupCount}
            onClick={handleOlder}
            type="button"
          >
            Older
          </button>
          <span className="usage-history-nav-label">
            Group {groupIndex + 1} of {detail.groupCount}
          </span>
          <button className="button" disabled={groupIndex === 0} onClick={handleNewer} type="button">
            Newer
          </button>
        </div>
        <UsageDashboardHistoryChart samples={detail.samples} windowEndAt={windowEndAt} windowStartAt={windowStartAt} />
        <p className="usage-history-frame">
          {dateUtil.formatDateTime(windowStartAt)} to {dateUtil.formatDateTime(windowEndAt)}
        </p>
        <p className="usage-history-stats">
          Peak {peakPercent}%. Latest {latestPercent}%. {sampleCountText}
        </p>
      </section>
    </div>
  )
}
