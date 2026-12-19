// Static-markup render tests for DashboardSessionBox, the compact session box
// of the dashboard. The repo has no DOM test environment, so these pin the
// class list of the box's article element, the only observable behavior of the
// finished pulse state: the box gains is-finished while its finished pulse
// window is open and drops it once the window has closed. The box owns its
// clock (state initialised from Date.now and refreshed by an interval), so the
// render runs under fake timers with a fixed system time; static rendering
// never mounts effects, so it is the initial clock value these tests pin. The
// window math itself is the service logic pinned by the contract in
// src/renderer/src/business/service/session-finished-pulse-service.contract.yaml.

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

const renderBox = (params: { finishedAtMs?: number; pulseMs?: number; session?: SessionInfo }): string => {
  const { finishedAtMs, pulseMs = 10000, session = createSession() } = params

  return renderToStaticMarkup(
    createElement(DashboardSessionBox, {
      finishedAtMs,
      isSubagentsExpanded: false,
      onFocus: () => undefined,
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
