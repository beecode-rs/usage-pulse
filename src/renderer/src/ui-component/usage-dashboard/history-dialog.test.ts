// Static-markup render tests for UsageDashboardHistoryDialog, the history
// modal of the usage dashboard. The repo has no DOM test environment and
// static rendering never mounts effects, so only the first render is pinned
// here: the loading state, which already shows the tracker name in its
// header, and no group navigation before a group is loaded.

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { UsageDashboardHistoryDialog } from '#src/renderer/src/ui-component/usage-dashboard/history-dialog'
import { UsageWindowKindMapper } from '#src/shared/business/enum/usage-window-kind-mapper-enum'

const renderDialog = (): string => {
  return renderToStaticMarkup(
    createElement(UsageDashboardHistoryDialog, {
      onClose: (): void => undefined,
      target: { trackerId: 'tracker-1', trackerName: 'Claude', windowKind: UsageWindowKindMapper.FIVE_HOUR_WINDOW },
    }),
  )
}

describe('UsageDashboardHistoryDialog [static markup]', () => {
  it('shows the loading state with the tracker name on the first render', () => {
    const markup = renderDialog()

    expect(markup).toContain('class="settings-panel usage-history-panel"')
    expect(markup).toContain('<h2 class="settings-panel-title">Claude ')
    expect(markup).toContain('Loading history…')
    expect(markup).toContain('<button class="button" type="button">Close</button>')
  })

  it('renders no group navigation before a group is loaded', () => {
    expect(renderDialog()).not.toContain('usage-history-nav')
  })
})
