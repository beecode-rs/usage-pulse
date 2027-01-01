// Static-markup render tests for DashboardUsageBox, the usage card of the
// dashboard, on the window toggle that switches the card between the session
// window and the quota window. The repo has no DOM test environment, so these
// pin what renderToStaticMarkup can see at the initial render: the session
// window is the one shown, with its label in the header, and the toggle is
// offered, titled after the quota window, only when the tracker reports a
// window for each pane. The switched state is not reachable here, because
// static rendering never dispatches the click; the pane split itself has its
// own contract in
// src/renderer/src/business/service/usage-window-service.contract.yaml.

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { DashboardUsageBox } from '#src/renderer/src/ui-component/dashboard/usage-box'
import { ProviderIdMapper } from '#src/shared/business/enum/provider-id-mapper-enum'
import { UsageActivityStatus } from '#src/shared/business/enum/usage-activity-status-enum'
import { type ProviderSnapshot, type UsageWindow } from '#src/shared/business/model/usage-model'

const fiveHourWindow: UsageWindow = { label: '5-hour window', resetAt: 18000000, usedPercent: 40, windowMs: 18000000 }
const weeklyWindow: UsageWindow = { label: 'Weekly', resetAt: 604800000, usedPercent: 55, windowMs: 604800000 }

const renderBox = (params: { usage: UsageWindow[] }): string => {
  const { usage } = params
  const providerSnapshot: ProviderSnapshot = {
    providerId: ProviderIdMapper.CLAUDE,
    status: UsageActivityStatus.OK,
    trackerId: 'tracker-1',
    trackerName: 'Claude',
    usage,
  }

  return renderToStaticMarkup(
    createElement(DashboardUsageBox, {
      isAutoRefreshPaused: false,
      isRefreshing: false,
      isTriggering: false,
      onOpenHistory: (): void => undefined,
      onRefresh: (): void => undefined,
      onTrigger: (): void => undefined,
      providerSnapshot,
      triggerCommand: 'claude -p "what is your name, only name" --model haiku',
    }),
  )
}

describe('DashboardUsageBox history button [static markup]', () => {
  it('offers the history of the shown window on the usage bar', () => {
    const markup = renderBox({ usage: [fiveHourWindow] })

    expect(markup).toContain('aria-label="Show Usage history"')
  })
})

describe('DashboardUsageBox window toggle [static markup]', () => {
  it('shows the session window and offers the quota window when the tracker reports both', () => {
    const markup = renderBox({ usage: [fiveHourWindow, weeklyWindow] })

    expect(markup).toContain('<span class="dashboard-usage-box-window">5-hour window</span>')
    expect(markup).toContain('class="provider-card-window-toggle"')
    expect(markup).toContain('title="Show Weekly"')
    expect(markup).not.toContain('title="Show 5-hour window"')
  })

  it('renders no toggle when the tracker reports only the session window', () => {
    const markup = renderBox({ usage: [fiveHourWindow] })

    expect(markup).toContain('<span class="dashboard-usage-box-window">5-hour window</span>')
    expect(markup).not.toContain('provider-card-window-toggle')
  })
})
