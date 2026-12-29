// Static-markup render tests for UsageDashboardUsageWindowBox, the usage window card
// of the usage dashboard, on the optional history button. The repo has no DOM test
// environment, so these pin what renderToStaticMarkup can see at the initial render:
// the button is offered only when both the window kind and the open-history callback
// are given, and the usage bar and the reset bar render either way. The click itself
// is not reachable here, because static rendering never dispatches it.

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { UsageDashboardUsageWindowBox } from '#src/renderer/src/ui-component/usage-dashboard/usage-window-box'
import { UsageWindowKindMapper } from '#src/shared/business/enum/usage-window-kind-mapper-enum'

type BoxProps = Parameters<typeof UsageDashboardUsageWindowBox>[0]

const renderBox = (params: Partial<Pick<BoxProps, 'onOpenHistory' | 'windowKind'>> = {}): string => {
  return renderToStaticMarkup(
    createElement(UsageDashboardUsageWindowBox, {
      onOpenHistory: params.onOpenHistory,
      resetAt: Date.now() + 60_000,
      title: '5-hour window',
      totalAmount: 200_000,
      usedAmount: 80_000,
      usedPercent: 40,
      windowKind: params.windowKind,
      windowMs: 18_000_000,
    }),
  )
}

describe('UsageDashboardUsageWindowBox history button [static markup]', () => {
  it('renders no history button when neither the window kind nor the callback is given', () => {
    const markup = renderBox()

    expect(markup).not.toContain('usage-dashboard-history-button')
    expect(markup).toContain('<span class="usage-window-box-title">5-hour window</span>')
    expect(markup).toContain('aria-label="5-hour window usage"')
    expect(markup).toContain('aria-label="time until 5-hour window reset"')
  })

  it('renders no history button when only the callback is given', () => {
    const markup = renderBox({ onOpenHistory: (): void => undefined })

    expect(markup).not.toContain('usage-dashboard-history-button')
    expect(markup).toContain('aria-label="5-hour window usage"')
    expect(markup).toContain('aria-label="time until 5-hour window reset"')
  })

  it('renders the history button when both the window kind and the callback are given', () => {
    const markup = renderBox({
      onOpenHistory: (): void => undefined,
      windowKind: UsageWindowKindMapper.FIVE_HOUR_WINDOW,
    })

    expect(markup).toContain('class="usage-dashboard-history-button"')
    expect(markup).toContain('aria-label="Show 5-hour window history"')
    expect(markup).toContain('aria-label="5-hour window usage"')
    expect(markup).toContain('aria-label="time until 5-hour window reset"')
  })
})
