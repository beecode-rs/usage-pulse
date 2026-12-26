// Static-markup render tests for UsageDashboardWindowToggleButton, the swap
// button that switches the dashboard usage box between its session window and
// its quota window. The repo has no DOM test environment, so these pin what
// renderToStaticMarkup can see: the button names the window it will show (the
// other one of the pair) in its title and aria label, reports the shown pane
// through aria-pressed, and carries the accent modifier only while the quota
// window is shown. The click itself is not reachable here: it is a plain
// callback prop.

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { UsageDashboardWindowToggleButton } from '#src/renderer/src/ui-component/usage-dashboard/window-toggle-button'

const renderButton = (params: { isQuotaSelected: boolean }): string => {
  const { isQuotaSelected } = params

  return renderToStaticMarkup(
    createElement(UsageDashboardWindowToggleButton, {
      isQuotaSelected,
      onClick: (): void => undefined,
      quotaOptionLabel: 'Weekly',
      sessionOptionLabel: '5-hour window',
    }),
  )
}

describe('UsageDashboardWindowToggleButton [static markup]', () => {
  it('offers the quota window while the session window is shown', () => {
    const markup = renderButton({ isQuotaSelected: false })

    expect(markup).toContain('<button')
    expect(markup).toContain('class="provider-card-window-toggle"')
    expect(markup).toContain('title="Show Weekly"')
    expect(markup).toContain('aria-label="Show Weekly"')
    expect(markup).toContain('aria-pressed="false"')
    expect(markup).not.toContain('is-quota-selected')
  })

  it('offers the session window and keeps the accent while the quota window is shown', () => {
    const markup = renderButton({ isQuotaSelected: true })

    expect(markup).toContain('class="provider-card-window-toggle is-quota-selected"')
    expect(markup).toContain('title="Show 5-hour window"')
    expect(markup).toContain('aria-label="Show 5-hour window"')
    expect(markup).toContain('aria-pressed="true"')
  })
})
