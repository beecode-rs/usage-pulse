// Static-markup render tests for UsageDashboardUsageBar, the plain usage bar, on the
// optional history button. The repo has no DOM test environment, so these pin what
// renderToStaticMarkup can see at the initial render: without the two history props the
// markup is the plain bar (one label span, no label group); with both props the label
// sits in a label group beside a history button. The meter, the fill and the value text
// render in every case. The click itself is not reachable here, because static rendering
// never dispatches it.

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { UsageDashboardUsageBar } from '#src/renderer/src/ui-component/usage-dashboard/usage-bar'
import { UsageWindowKindMapper } from '#src/shared/business/enum/usage-window-kind-mapper-enum'

type BarProps = Parameters<typeof UsageDashboardUsageBar>[0]

const renderBar = (params: Partial<Pick<BarProps, 'onOpenHistory' | 'windowKind'>> = {}): string => {
  return renderToStaticMarkup(
    createElement(UsageDashboardUsageBar, {
      label: 'MCP quota',
      onOpenHistory: params.onOpenHistory,
      percent: 60,
      valueText: '120 of 200',
      windowKind: params.windowKind,
    }),
  )
}

const expectMeter = (markup: string): void => {
  expect(markup).toContain('class="usage-bar"')
  expect(markup).toContain('role="meter"')
  expect(markup).toContain('aria-label="MCP quota usage"')
  expect(markup).toContain('aria-valuenow="60"')
  expect(markup).toContain('class="usage-bar-fill"')
  expect(markup).toContain('width:60%')
  expect(markup).toContain('<span class="usage-bar-value">120 of 200</span>')
}

describe('UsageDashboardUsageBar history button [static markup]', () => {
  it('renders the plain label when neither the window kind nor the callback is given', () => {
    const markup = renderBar()

    expectMeter(markup)
    expect(markup).toContain('<span class="usage-bar-label">MCP quota</span>')
    expect(markup).not.toContain('usage-bar-label-group')
    expect(markup).not.toContain('usage-dashboard-history-button')
  })

  it('renders the plain label when only the callback is given', () => {
    const markup = renderBar({ onOpenHistory: (): void => undefined })

    expectMeter(markup)
    expect(markup).toContain('<span class="usage-bar-label">MCP quota</span>')
    expect(markup).not.toContain('usage-bar-label-group')
    expect(markup).not.toContain('usage-dashboard-history-button')
  })

  it('wraps the label in a label group with the history button when both props are given', () => {
    const markup = renderBar({
      onOpenHistory: (): void => undefined,
      windowKind: UsageWindowKindMapper.MCP_QUOTA,
    })

    expectMeter(markup)
    expect(markup).toContain('class="usage-bar-label-group"')
    expect(markup).toContain('<span class="usage-bar-label">MCP quota</span>')
    expect(markup).toContain('class="usage-dashboard-history-button"')
    expect(markup).toContain('aria-label="Show MCP quota history"')
  })
})
