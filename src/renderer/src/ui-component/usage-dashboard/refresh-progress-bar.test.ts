// Static-markup render tests for UsageDashboardRefreshProgressBar, the
// progress meter of the usage dashboard provider cards. The repo has no DOM
// test environment, so these pin what renderToStaticMarkup can see: no markup
// without a next refresh or while paused (the component returns undefined
// before the meter renders), and the meter's aria-valuenow and fill width at
// the percent through the cycle at the initial now, including the aria label
// override. The bar reads the clock through useState(Date.now), so the render
// runs under fake timers with a fixed system time; static rendering never
// mounts effects, so it is the initial clock value these tests pin. The tick
// loop (1 s interval) and the percent math itself
// (refreshProgressService.resolvePercent) are not reachable here: the loop is
// effect-only and the math has its own contract in
// src/renderer/src/business/service/refresh-progress-service.contract.yaml.

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { UsageDashboardRefreshProgressBar } from '#src/renderer/src/ui-component/usage-dashboard/refresh-progress-bar'

const nowMs = 60000

describe('UsageDashboardRefreshProgressBar [static markup]', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('renders no markup without a next refresh', () => {
    vi.useFakeTimers()
    vi.setSystemTime(nowMs)

    const markup = renderToStaticMarkup(
      createElement(UsageDashboardRefreshProgressBar, {
        isAutoRefreshPaused: false,
        nextRefreshAt: undefined,
        refreshIntervalMs: 1000,
      }),
    )

    expect(markup).toBe('')
  })

  it('renders no markup while auto refresh is paused', () => {
    vi.useFakeTimers()
    vi.setSystemTime(nowMs)

    const markup = renderToStaticMarkup(
      createElement(UsageDashboardRefreshProgressBar, {
        isAutoRefreshPaused: true,
        nextRefreshAt: 70000,
        refreshIntervalMs: 20000,
      }),
    )

    expect(markup).toBe('')
  })

  it('renders the meter at the percent through the cycle at the initial now', () => {
    vi.useFakeTimers()
    vi.setSystemTime(nowMs)

    const markup = renderToStaticMarkup(
      createElement(UsageDashboardRefreshProgressBar, {
        ariaLabel: 'Claude refresh',
        isAutoRefreshPaused: false,
        nextRefreshAt: 70000,
        refreshIntervalMs: 20000,
      }),
    )

    expect(markup).toContain('aria-label="Claude refresh"')
    expect(markup).toContain('aria-valuenow="50"')
    expect(markup).toContain('width:50%')
    expect(markup).toContain('role="meter"')
  })

  it('falls back to the default aria label', () => {
    vi.useFakeTimers()
    vi.setSystemTime(nowMs)

    const markup = renderToStaticMarkup(
      createElement(UsageDashboardRefreshProgressBar, {
        isAutoRefreshPaused: false,
        nextRefreshAt: 70000,
        refreshIntervalMs: 20000,
      }),
    )

    expect(markup).toContain('aria-label="Time until next auto-refresh"')
  })
})
