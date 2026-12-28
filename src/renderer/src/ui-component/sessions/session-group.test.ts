import { type ReactElement, createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { SessionsSessionGroup } from '#src/renderer/src/ui-component/sessions/session-group'
import { SessionStatusMapper } from '#src/shared/business/enum/session-status-mapper-enum'

const createCards = (): ReactElement =>
  createElement('div', null, createElement('article', null, 'first'), createElement('article', null, 'second'))

const countOccurrences = (params: { haystack: string; needle: string }): number => {
  const { haystack, needle } = params

  return haystack.split(needle).length - 1
}

const renderGroup = (params: { hostLabel?: string; isExpanded?: boolean; status?: SessionStatusMapper }): string => {
  const { hostLabel, isExpanded = false, status = SessionStatusMapper.IDLE } = params

  return renderToStaticMarkup(
    createElement(SessionsSessionGroup, {
      children: createCards(),
      hostLabel,
      isExpanded,
      onToggle: () => undefined,
      path: '/repo/usage-pulse',
      status,
      summaryLabel: '6 sessions · 2 working',
      title: 'usage-pulse',
    }),
  )
}

const renderGroupWithoutPath = (): string =>
  renderToStaticMarkup(
    createElement(SessionsSessionGroup, {
      children: createCards(),
      isExpanded: false,
      onToggle: () => undefined,
      status: SessionStatusMapper.IDLE,
      summaryLabel: '3 sessions',
      title: 'Idle sessions',
    }),
  )

describe('SessionsSessionGroup', () => {
  it('renders a collapsed section with a single collapsed toggle button titled with the path', () => {
    const markup = renderGroup({})

    expect(markup).toContain('<section class="session-group">')
    expect(countOccurrences({ haystack: markup, needle: '<button' })).toBe(1)
    expect(markup).toContain(
      '<button aria-expanded="false" class="session-group-toggle is-idle" title="/repo/usage-pulse" type="button">',
    )
    expect(markup).not.toContain('is-expanded')
    expect(markup).not.toContain('aria-label')
  })

  it('flags the section and the toggle while expanded', () => {
    const markup = renderGroup({ isExpanded: true })

    expect(markup).toContain('<section class="session-group is-expanded">')
    expect(markup).toContain('<button aria-expanded="true" class="session-group-toggle is-idle is-expanded"')
  })

  it.each([SessionStatusMapper.BUSY, SessionStatusMapper.WAITING, SessionStatusMapper.IDLE])(
    'puts the %s status class on the toggle and the dot',
    (status) => {
      const markup = renderGroup({ status })

      expect(markup).toContain(`class="session-group-toggle is-${status}"`)
      expect(markup).toContain(`<span class="session-status-dot is-${status}"></span>`)
    },
  )

  it('orders one chevron, the dot, the title, the path and the summary', () => {
    const markup = renderGroup({})
    const positions = [
      'class="session-group-toggle-chevron"',
      'class="session-status-dot',
      '<span class="session-group-title">usage-pulse</span>',
      '<span class="session-group-path">/repo/usage-pulse</span>',
      '<span class="session-group-summary">6 sessions · 2 working</span>',
    ].map((needle) => markup.indexOf(needle))

    expect(countOccurrences({ haystack: markup, needle: 'session-group-toggle-chevron' })).toBe(1)
    expect(positions).not.toContain(-1)
    expect(positions).toEqual([...positions].sort((first, second) => first - second))
  })

  it('renders no host chip without a host label', () => {
    const markup = renderGroup({})

    expect(markup).not.toContain('session-host-chip')
  })

  it('renders the host chip with the server icon between the title and the path', () => {
    const markup = renderGroup({ hostLabel: 'host one' })

    expect(markup).toMatch(/<span class="session-card-meta session-host-chip"><svg[^>]*width="12".*?<\/svg>host one</)
    expect(markup.indexOf('session-group-title')).toBeLessThan(markup.indexOf('session-host-chip'))
    expect(markup.indexOf('session-host-chip')).toBeLessThan(markup.indexOf('session-group-path'))
  })

  it('renders the children unchanged inside the group grid, after the button', () => {
    const markup = renderGroup({})
    const childrenMarkup = renderToStaticMarkup(createCards())

    expect(markup).toContain(`</button><div class="session-group-grid">${childrenMarkup}</div></section>`)
  })

  it('renders no title attribute and no path element without a path', () => {
    const markup = renderGroupWithoutPath()

    expect(markup).toContain('<button aria-expanded="false" class="session-group-toggle is-idle" type="button">')
    expect(markup).not.toContain('title=')
    expect(markup).not.toContain('session-group-path')
  })

  it('keeps the summary after the title and the children inside the grid without a path', () => {
    const markup = renderGroupWithoutPath()
    const childrenMarkup = renderToStaticMarkup(createCards())

    expect(markup).toContain(
      '<span class="session-group-title">Idle sessions</span><span class="session-group-summary">3 sessions</span></button>',
    )
    expect(markup).toContain(`</button><div class="session-group-grid">${childrenMarkup}</div></section>`)
  })
})
