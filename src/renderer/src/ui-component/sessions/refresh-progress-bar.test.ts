// Static-markup render tests for SessionsRefreshProgressBar, the progress
// meter of the sessions list. The repo has no DOM test environment, so these
// pin what renderToStaticMarkup can see: no markup without a cycle or while
// paused (the component returns undefined before the meter renders), and the
// meter's aria-valuenow and fill width at the percent through the cycle at the
// initial now. The bar reads the clock through useState(Date.now), so the
// render runs under fake timers with a fixed system time; static rendering
// never mounts effects, so it is the initial clock value these tests pin. The
// tick loop (1 s interval) and the percent math itself
// (refreshProgressService.resolvePercent) are not reachable here: the loop is
// effect-only and the math has its own contract in
// src/renderer/src/business/service/refresh-progress-service.contract.yaml.

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { SessionsRefreshProgressBar } from '#src/renderer/src/ui-component/sessions/refresh-progress-bar'

const nowMs = 60000

describe('SessionsRefreshProgressBar [static markup]', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('renders no markup without a cycle', () => {
    vi.useFakeTimers()
    vi.setSystemTime(nowMs)

    const markup = renderToStaticMarkup(
      createElement(SessionsRefreshProgressBar, {
        cycleStartedAtMs: undefined,
        isAutoRefreshPaused: false,
        refreshIntervalMs: 1000,
      }),
    )

    expect(markup).toBe('')
  })

  it('renders no markup while auto refresh is paused', () => {
    vi.useFakeTimers()
    vi.setSystemTime(nowMs)

    const markup = renderToStaticMarkup(
      createElement(SessionsRefreshProgressBar, {
        cycleStartedAtMs: 50000,
        isAutoRefreshPaused: true,
        refreshIntervalMs: 20000,
      }),
    )

    expect(markup).toBe('')
  })

  it('renders the meter at the percent through the cycle at the initial now', () => {
    vi.useFakeTimers()
    vi.setSystemTime(nowMs)

    const markup = renderToStaticMarkup(
      createElement(SessionsRefreshProgressBar, {
        cycleStartedAtMs: 50000,
        isAutoRefreshPaused: false,
        refreshIntervalMs: 20000,
      }),
    )

    expect(markup).toContain('aria-valuenow="50"')
    expect(markup).toContain('width:50%')
    expect(markup).toContain('role="meter"')
  })
})
