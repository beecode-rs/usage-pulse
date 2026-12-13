// Static-markup render tests for SessionsSessionStack, the wrapper that turns
// a session card into a stacked card when the session carries subagents. The
// repo has no DOM test environment, so these pin the rendered structure by
// asserting on the renderToStaticMarkup string: the wrapper class flags
// (empty, depth, rolled-up subagent status, expanded), the decorative plate
// buttons (count, layer classes, accessibility attributes, disabled while
// expanded) and the unchanged children placed after the plates. The label and
// status wording itself is pinned by the service contract in
// src/renderer/src/business/service/session-presentation-service.contract.yaml.

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { SessionsSessionStack } from '#src/renderer/src/ui-component/sessions/session-stack'
import { SessionProviderMapper } from '#src/shared/business/enum/session-provider-mapper-enum'
import { SessionStatusMapper } from '#src/shared/business/enum/session-status-mapper-enum'
import { type SessionInfo, type SessionSubagentInfo } from '#src/shared/business/model/session-model'

const cardChildMarkup = '<article>card body</article>'

const createSubagent = (params: Partial<SessionSubagentInfo> = {}): SessionSubagentInfo => ({
  agent: 'code-explorer',
  model: 'glm-4.7',
  name: 'explore auth flows',
  sessionId: 'sub-1',
  startedAt: 1000,
  status: SessionStatusMapper.BUSY,
  ...params,
})

const createSession = (params: Partial<SessionInfo> = {}): SessionInfo => ({
  cwd: '/repo/usage-pulse',
  kind: 'main',
  name: 'main session',
  pid: 101,
  provider: SessionProviderMapper.OPENCODE,
  sessionId: 'sid-1',
  startedAt: 0,
  status: SessionStatusMapper.BUSY,
  ...params,
})

const countOccurrences = (params: { haystack: string; needle: string }): number => {
  const { haystack, needle } = params

  return haystack.split(needle).length - 1
}

const renderStack = (params: { isExpanded?: boolean; session: SessionInfo }): string => {
  const { isExpanded = false, session } = params

  return renderToStaticMarkup(
    createElement(SessionsSessionStack, {
      children: createElement('article', null, 'card body'),
      isExpanded,
      onToggle: () => undefined,
      session,
    }),
  )
}

describe('SessionsSessionStack', () => {
  it('renders a single empty wrapper div with the children and no plate when the session has no subagents key', () => {
    const markup = renderStack({ session: createSession() })

    expect(markup).toContain('<div class="session-stack is-empty">')
    expect(countOccurrences({ haystack: markup, needle: '<div' })).toBe(1)
    expect(markup).not.toContain('session-stack-layer')
    expect(markup).not.toContain('<button')
    expect(markup).toContain(cardChildMarkup)
  })

  it('renders the empty wrapper when the subagents array is empty', () => {
    const markup = renderStack({ session: createSession({ subagents: [] }) })

    expect(markup).toContain('<div class="session-stack is-empty">')
    expect(markup).not.toContain('session-stack-layer')
    expect(markup).toContain(cardChildMarkup)
  })

  it('renders exactly one layer-1 plate before the children for a single subagent', () => {
    const markup = renderStack({ session: createSession({ subagents: [createSubagent()] }) })

    expect(markup).toContain('<div class="session-stack is-depth-1 is-busy">')
    expect(countOccurrences({ haystack: markup, needle: '<div' })).toBe(1)
    expect(countOccurrences({ haystack: markup, needle: '<button' })).toBe(1)
    expect(countOccurrences({ haystack: markup, needle: 'session-stack-layer is-layer-1' })).toBe(1)
    expect(markup).not.toContain('is-layer-2')
    expect(markup.indexOf('session-stack-layer')).toBeLessThan(markup.indexOf(cardChildMarkup))
  })

  it('renders one layer-1 plate and one layer-2 plate for two subagents', () => {
    const markup = renderStack({
      session: createSession({
        subagents: [createSubagent(), createSubagent({ name: 'review the pr', sessionId: 'sub-2' })],
      }),
    })

    expect(markup).toContain('<div class="session-stack is-depth-2 is-busy">')
    expect(countOccurrences({ haystack: markup, needle: '<button' })).toBe(2)
    expect(countOccurrences({ haystack: markup, needle: 'session-stack-layer is-layer-1' })).toBe(1)
    expect(countOccurrences({ haystack: markup, needle: 'session-stack-layer is-layer-2' })).toBe(1)
  })

  it('rolls a waiting subagent that is not the first up to is-waiting instead of is-busy', () => {
    const markup = renderStack({
      session: createSession({
        subagents: [createSubagent(), createSubagent({ sessionId: 'sub-2', status: SessionStatusMapper.WAITING })],
      }),
    })

    expect(markup).toContain('<div class="session-stack is-depth-2 is-waiting">')
    expect(markup).not.toContain('is-busy')
  })

  it('flags the wrapper as expanded and disables every plate while expanded', () => {
    const markup = renderStack({
      isExpanded: true,
      session: createSession({ subagents: [createSubagent(), createSubagent({ sessionId: 'sub-2' })] }),
    })

    expect(markup).toContain('<div class="session-stack is-depth-2 is-busy is-expanded">')
    expect(countOccurrences({ haystack: markup, needle: 'disabled=""' })).toBe(2)
  })

  it('keeps every plate enabled while collapsed', () => {
    const markup = renderStack({
      session: createSession({ subagents: [createSubagent(), createSubagent({ sessionId: 'sub-2' })] }),
    })

    expect(markup).not.toContain('disabled')
  })

  it('marks every plate aria-hidden, out of the tab order, titled with Expand, and without aria-label', () => {
    const markup = renderStack({
      session: createSession({ subagents: [createSubagent(), createSubagent({ sessionId: 'sub-2' })] }),
    })

    expect(countOccurrences({ haystack: markup, needle: 'aria-hidden="true"' })).toBe(2)
    expect(countOccurrences({ haystack: markup, needle: 'tabindex="-1"' })).toBe(2)
    expect(countOccurrences({ haystack: markup, needle: 'title="Expand ' })).toBe(2)
    expect(markup).toContain('title="Expand 2 active subagents for main session"')
    expect(markup).not.toContain('aria-label')
  })

  it('renders the children unchanged, after every plate', () => {
    const markup = renderStack({
      session: createSession({ subagents: [createSubagent(), createSubagent({ sessionId: 'sub-2' })] }),
    })
    const standaloneChildMarkup = renderToStaticMarkup(createElement('article', null, 'card body'))

    expect(standaloneChildMarkup).toBe(cardChildMarkup)
    expect(markup).toContain(standaloneChildMarkup)
    expect(markup.lastIndexOf('session-stack-layer')).toBeLessThan(markup.indexOf(standaloneChildMarkup))
  })
})
