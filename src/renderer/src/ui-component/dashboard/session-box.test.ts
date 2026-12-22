// Static-markup render tests for DashboardSessionBox, the compact session box
// of the dashboard. The repo has no DOM test environment, so these pin the
// class list of the box's article element, the only observable behavior of the
// finished pulse state: the box gains is-finished while its finished pulse
// window is open and drops it once the window has closed. The box reads the
// clock through its finished pulse hook (state initialised from Date.now), so
// the render runs under fake timers with a fixed system time; static rendering
// never mounts effects, so it is the initial clock value these tests pin. The
// window math itself is the service logic pinned by the contract in
// src/renderer/src/business/service/session-finished-pulse-service.contract.yaml.
// The same static render pins the per-session refresh button of the box: one
// button titled after its session, plain and enabled at rest, marked
// is-refreshing and disabled while the session refresh is in flight.

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { DashboardSessionBox } from '#src/renderer/src/ui-component/dashboard/session-box'
import { SessionProviderMapper } from '#src/shared/business/enum/session-provider-mapper-enum'
import { SessionStatusMapper } from '#src/shared/business/enum/session-status-mapper-enum'
import { type SessionInfo } from '#src/shared/business/model/session-model'

const nowMs = 1700000000000

const createSession = (params: Partial<SessionInfo> = {}): SessionInfo => ({
  cwd: '/repo/usage-pulse',
  kind: 'main',
  name: 'main session',
  pid: 101,
  provider: SessionProviderMapper.OPENCODE,
  sessionId: 'sid-1',
  startedAt: nowMs - 60000,
  status: SessionStatusMapper.IDLE,
  ...params,
})

const renderBox = (params: {
  finishedAtMs?: number
  isRefreshing?: boolean
  pulseMs?: number
  session?: SessionInfo
}): string => {
  const { finishedAtMs, isRefreshing = false, pulseMs = 10000, session = createSession() } = params

  return renderToStaticMarkup(
    createElement(DashboardSessionBox, {
      finishedAtMs,
      isRefreshing,
      isSubagentsExpanded: false,
      onFocus: () => undefined,
      onRefresh: () => undefined,
      onToggleSubagents: () => undefined,
      pulseMs,
      session,
    }),
  )
}

describe('DashboardSessionBox', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('carries is-finished alongside is-idle while the finished pulse window is open', () => {
    vi.useFakeTimers()
    vi.setSystemTime(nowMs)

    const markup = renderBox({ finishedAtMs: nowMs - 5000 })

    expect(markup).toContain('<article class="dashboard-session-box is-idle is-finished"')
  })

  it('drops is-finished once the finished pulse window has closed', () => {
    vi.useFakeTimers()
    vi.setSystemTime(nowMs)

    const boundaryMarkup = renderBox({ finishedAtMs: nowMs - 10000 })
    const closedMarkup = renderBox({ finishedAtMs: nowMs - 60000 })

    expect(boundaryMarkup).toContain('<article class="dashboard-session-box is-idle"')
    expect(boundaryMarkup).not.toContain('is-finished')
    expect(closedMarkup).toContain('<article class="dashboard-session-box is-idle"')
    expect(closedMarkup).not.toContain('is-finished')
  })
})

describe('DashboardSessionBox refresh button', () => {
  it('renders one refresh button titled after the session', () => {
    const markup = renderBox({ session: createSession({ name: 'ralph: task-1-todo-skill' }) })
    const refreshButtons = markup.match(/class="session-refresh-button[^"]*"/g) ?? []

    expect(refreshButtons).toEqual(['class="session-refresh-button"'])
    expect(markup).toContain('title="Refresh ralph: task-1-todo-skill"')
    expect(markup).toContain('aria-label="Refresh ralph: task-1-todo-skill"')
  })

  it('leaves the refresh button enabled at rest', () => {
    const markup = renderBox({})

    expect(markup).not.toContain('is-refreshing')
    expect(markup).not.toContain('disabled')
  })

  it('spins and disables the refresh button while the session refresh is in flight', () => {
    const markup = renderBox({ isRefreshing: true })

    expect(markup).toMatch(/<button[^>]*class="session-refresh-button is-refreshing"[^>]*disabled/)
  })
})
