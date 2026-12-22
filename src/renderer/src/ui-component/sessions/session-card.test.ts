// Static-markup render tests for SessionsSessionCard, the session card of the
// sessions list. The repo has no DOM test environment, so these pin the class
// list of the card's article element, the only observable behavior of the
// finished pulse state: an idle card gains is-finished while its finished pulse
// window is open, drops it at and past the boundary, never gains it without a
// recorded finish or with the pulse duration off, stays a plain is-busy card
// and keeps is-remote after is-finished. The card reads the clock through its
// finished pulse hook (state initialised from Date.now), so the render runs
// under fake timers with a fixed system time; static rendering never mounts
// effects, so it is the initial clock value these tests pin. The window math
// itself (undefined finishedAtMs, the exact boundary, pulseMs 0) is the service
// logic pinned by the contract in
// src/renderer/src/business/service/session-finished-pulse-service.contract.yaml.
// The same static render pins the per-session refresh button: every card
// carries one titled after its session, it is a plain enabled button at rest,
// and it carries is-refreshing and the disabled attribute while the session
// refresh is in flight. What a click does is the flow pinned by the contract
// in src/renderer/src/business/service/session-refresh-service.contract.yaml.

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { SessionsSessionCard } from '#src/renderer/src/ui-component/sessions/session-card'
import { SessionProviderMapper } from '#src/shared/business/enum/session-provider-mapper-enum'
import { SessionStatusMapper } from '#src/shared/business/enum/session-status-mapper-enum'
import { type SessionInfo } from '#src/shared/business/model/session-model'

const nowMs = 60000

const createSession = (params: Partial<SessionInfo> = {}): SessionInfo => ({
  cwd: '/repo/usage-pulse',
  kind: 'main',
  name: 'main session',
  pid: 101,
  provider: SessionProviderMapper.OPENCODE,
  sessionId: 'sid-1',
  startedAt: 0,
  status: SessionStatusMapper.IDLE,
  ...params,
})

const renderCard = (params: {
  finishedAtMs?: number
  isRefreshing?: boolean
  pulseMs?: number
  session?: SessionInfo
}): string => {
  const { finishedAtMs, isRefreshing = false, pulseMs = 10000, session = createSession() } = params

  return renderToStaticMarkup(
    createElement(SessionsSessionCard, {
      finishedAtMs,
      isExpanded: false,
      isRefreshing,
      isSubagentsExpanded: false,
      onFocus: () => undefined,
      onRefresh: () => undefined,
      onToggle: () => undefined,
      onToggleSubagents: () => undefined,
      pulseMs,
      session,
    }),
  )
}

describe('SessionsSessionCard', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('carries is-finished alongside is-idle while the finished pulse window is open', () => {
    vi.useFakeTimers()
    vi.setSystemTime(nowMs)

    const markup = renderCard({ finishedAtMs: nowMs - 5000 })

    expect(markup).toContain('<article class="session-card is-idle is-finished"')
  })

  it('drops is-finished exactly at the pulse boundary', () => {
    vi.useFakeTimers()
    vi.setSystemTime(nowMs)

    const markup = renderCard({ finishedAtMs: nowMs - 10000 })

    expect(markup).toContain('<article class="session-card is-idle"')
    expect(markup).not.toContain('is-finished')
  })

  it('drops is-finished long after the finished pulse window has closed', () => {
    vi.useFakeTimers()
    vi.setSystemTime(nowMs)

    const markup = renderCard({ finishedAtMs: nowMs - 60000 })

    expect(markup).toContain('<article class="session-card is-idle"')
    expect(markup).not.toContain('is-finished')
  })

  it('renders no is-finished for a session with no recorded finish', () => {
    const markup = renderCard({})

    expect(markup).toContain('<article class="session-card is-idle"')
    expect(markup).not.toContain('is-finished')
  })

  it('renders no is-finished when the pulse duration is 0', () => {
    vi.useFakeTimers()
    vi.setSystemTime(nowMs)

    const markup = renderCard({ finishedAtMs: nowMs - 5000, pulseMs: 0 })

    expect(markup).toContain('<article class="session-card is-idle"')
    expect(markup).not.toContain('is-finished')
  })

  it('renders a busy card as is-busy without is-finished', () => {
    const markup = renderCard({ session: createSession({ status: SessionStatusMapper.BUSY }) })

    expect(markup).toContain('<article class="session-card is-busy"')
    expect(markup).not.toContain('is-finished')
  })

  it('keeps is-remote after is-finished in the class order', () => {
    vi.useFakeTimers()
    vi.setSystemTime(nowMs)

    const markup = renderCard({
      finishedAtMs: nowMs - 5000,
      session: createSession({ hostId: 'host-1', hostLabel: 'host one' }),
    })

    expect(markup).toContain('<article class="session-card is-idle is-finished is-remote"')
  })
})

describe('SessionsSessionCard refresh button', () => {
  it('renders one refresh button titled after the session', () => {
    const markup = renderCard({ session: createSession({ name: 'ralph: task-1-todo-skill' }) })
    const refreshButtons = markup.match(/class="session-refresh-button[^"]*"/g) ?? []

    expect(refreshButtons).toEqual(['class="session-refresh-button"'])
    expect(markup).toContain('title="Refresh ralph: task-1-todo-skill"')
    expect(markup).toContain('aria-label="Refresh ralph: task-1-todo-skill"')
  })

  it('leaves the refresh button enabled at rest', () => {
    const markup = renderCard({})

    expect(markup).not.toContain('is-refreshing')
    expect(markup).not.toContain('disabled')
  })

  it('spins and disables the refresh button while the session refresh is in flight', () => {
    const markup = renderCard({ isRefreshing: true })

    expect(markup).toMatch(/<button[^>]*class="session-refresh-button is-refreshing"[^>]*disabled/)
  })

  it('renders the refresh button for a session without a focus button', () => {
    const markup = renderCard({ session: createSession({ cwd: '', pid: undefined }) })

    expect(markup).toContain('class="session-refresh-button"')
    expect(markup).not.toContain('session-focus-button')
  })
})
