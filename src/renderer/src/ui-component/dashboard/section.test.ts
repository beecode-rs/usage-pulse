// Static-markup render tests for DashboardSection, the titled band of the
// dashboard that stacks a heading above its own grid of cards. The repo has no
// DOM test environment, so these pin what renderToStaticMarkup can see: the
// section is an element with the dashboard-section class, the title is rendered
// once as its heading, and the children land inside a grid of their own. That
// own grid per section is what keeps usage cards and session cards on separate
// rows of the dashboard.

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { DashboardSection } from '#src/renderer/src/ui-component/dashboard/section'

const renderSection = (params: { title: string }): string => {
  const { title } = params

  return renderToStaticMarkup(
    createElement(DashboardSection, {
      children: createElement('article', { className: 'card' }, 'card body'),
      title,
    }),
  )
}

describe('DashboardSection', () => {
  it('renders a section titled after the given title', () => {
    const markup = renderSection({ title: 'Usage' })

    expect(markup).toContain('<section class="dashboard-section">')
    expect(markup).toContain('<h2 class="dashboard-section-title">Usage</h2>')
  })

  it('renders its children inside a grid of their own', () => {
    const markup = renderSection({ title: 'Sessions' })

    expect(markup).toContain('<div class="dashboard-grid"><article class="card">card body</article></div>')
  })
})
