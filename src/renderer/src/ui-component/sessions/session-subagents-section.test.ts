// Static-markup render tests for SessionsSubagentsSection, the expandable
// subagent list rendered under a stacked session card. The repo has no DOM
// test environment, so these pin the rendered structure by asserting on the
// renderToStaticMarkup string: the toggle button (aria-expanded, class flags,
// count label), the list that only exists while expanded, the idle note tied
// to the parent's own status, the Waiting pill and the title fallbacks. The
// label, status and title wording itself is pinned by the service contract in
// src/renderer/src/business/service/session-presentation-service.contract.yaml.

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { SessionsSubagentsSection } from '#src/renderer/src/ui-component/sessions/session-subagents-section'
import { SessionStatusMapper } from '#src/shared/business/enum/session-status-mapper-enum'
import { type SessionSubagentInfo } from '#src/shared/business/model/session-model'

const createSubagent = (params: Partial<SessionSubagentInfo> = {}): SessionSubagentInfo => ({
  agent: 'code-explorer',
  model: 'glm-4.7',
  name: 'explore auth flows',
  sessionId: 'sub-1',
  startedAt: 1000,
  status: SessionStatusMapper.BUSY,
  ...params,
})

const countOccurrences = (params: { haystack: string; needle: string }): number => {
  const { haystack, needle } = params

  return haystack.split(needle).length - 1
}

const renderSection = (params: {
  isExpanded?: boolean
  ownStatus?: SessionStatusMapper
  subagents: SessionSubagentInfo[]
}): string => {
  const { isExpanded = false, ownStatus, subagents } = params

  return renderToStaticMarkup(
    createElement(SessionsSubagentsSection, {
      isExpanded,
      nowMs: 301000,
      onToggle: () => undefined,
      ownStatus,
      subagents,
    }),
  )
}

describe('SessionsSubagentsSection', () => {
  it('renders the toggle as a button with aria-expanded and the count label inside', () => {
    const markup = renderSection({
      isExpanded: true,
      subagents: [
        createSubagent(),
        createSubagent({ sessionId: 'sub-2' }),
        createSubagent({ sessionId: 'sub-3', status: SessionStatusMapper.WAITING }),
      ],
    })

    expect(markup).toMatch(/<button[^>]*class="session-subagents-toggle is-waiting is-expanded"/)
    expect(markup).toContain('aria-expanded="true"')
    expect(markup).toContain('<span class="session-subagents-count">3 active subagents · 1 waiting</span>')
  })

  it('reflects the collapsed state on aria-expanded and on the toggle class', () => {
    const markup = renderSection({ subagents: [createSubagent()] })

    expect(markup).toMatch(/<button[^>]*class="session-subagents-toggle"/)
    expect(markup).toContain('aria-expanded="false"')
    expect(markup).toContain('<span class="session-subagents-count">1 active subagent</span>')
  })

  it('carries is-waiting on the toggle exactly when at least one subagent waits', () => {
    const waitingMarkup = renderSection({
      subagents: [createSubagent(), createSubagent({ sessionId: 'sub-2', status: SessionStatusMapper.WAITING })],
    })

    expect(waitingMarkup).toMatch(/class="session-subagents-toggle is-waiting"/)

    const busyMarkup = renderSection({
      subagents: [createSubagent(), createSubagent({ sessionId: 'sub-2' })],
    })

    expect(busyMarkup).not.toContain('is-waiting')
    expect(busyMarkup).toMatch(/class="session-subagents-toggle"/)
  })

  it('adds is-expanded to the toggle when expanded without a waiting subagent', () => {
    const markup = renderSection({ isExpanded: true, subagents: [createSubagent()] })

    expect(markup).toMatch(/class="session-subagents-toggle is-expanded"/)
  })

  it('renders the list with one row per subagent, in order, only while expanded', () => {
    const subagents = [
      createSubagent({ name: 'alpha task', sessionId: 'sub-1' }),
      createSubagent({ name: 'beta task', sessionId: 'sub-2' }),
      createSubagent({ name: 'gamma task', sessionId: 'sub-3' }),
    ]
    const markup = renderSection({ isExpanded: true, subagents })

    expect(markup).toContain('class="session-subagents-list"')
    expect(countOccurrences({ haystack: markup, needle: '<li class="session-subagent">' })).toBe(3)
    expect(markup.indexOf('title="alpha task"')).toBeLessThan(markup.indexOf('title="beta task"'))
    expect(markup.indexOf('title="beta task"')).toBeLessThan(markup.indexOf('title="gamma task"'))

    const collapsedMarkup = renderSection({ subagents })

    expect(collapsedMarkup).not.toContain('session-subagents-list')
    expect(collapsedMarkup).not.toContain('<li class="session-subagent">')
  })

  it('renders the idle note only when the own status is idle', () => {
    const noteMarkup = renderSection({
      isExpanded: true,
      ownStatus: SessionStatusMapper.IDLE,
      subagents: [createSubagent()],
    })

    expect(noteMarkup).toContain('<p class="session-subagents-note">Main session idle, waiting on subagents</p>')

    const busyMarkup = renderSection({
      isExpanded: true,
      ownStatus: SessionStatusMapper.BUSY,
      subagents: [createSubagent()],
    })

    expect(busyMarkup).not.toContain('Main session idle')

    const undefinedStatusMarkup = renderSection({
      isExpanded: true,
      subagents: [createSubagent()],
    })

    expect(undefinedStatusMarkup).not.toContain('Main session idle')
  })

  it('renders the Waiting pill for a waiting subagent only', () => {
    const markup = renderSection({
      isExpanded: true,
      subagents: [createSubagent(), createSubagent({ sessionId: 'sub-2', status: SessionStatusMapper.WAITING })],
    })

    expect(countOccurrences({ haystack: markup, needle: 'session-subagent-status-pill' })).toBe(1)
    expect(markup).toContain('<span class="session-subagent-status-pill">Waiting</span>')

    const busyMarkup = renderSection({ isExpanded: true, subagents: [createSubagent()] })

    expect(busyMarkup).not.toContain('session-subagent-status-pill')
  })

  it('falls back to the agent for a whitespace-only name and to the fixed fallback for blank name and agent', () => {
    const agentFallbackMarkup = renderSection({
      isExpanded: true,
      subagents: [createSubagent({ agent: '  code-explorer  ', name: '   ' })],
    })

    expect(agentFallbackMarkup).toContain(
      '<span class="session-subagent-title" title="code-explorer">code-explorer</span>',
    )

    const backgroundMarkup = renderSection({
      isExpanded: true,
      subagents: [createSubagent({ agent: '', name: '' })],
    })

    expect(backgroundMarkup).toContain(
      '<span class="session-subagent-title" title="Background subagent">Background subagent</span>',
    )
  })
})
