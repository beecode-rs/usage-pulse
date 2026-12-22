// Static-markup render tests for SessionsStuckSessionDialog, the confirmation
// behind the per-session refresh button (the repo has no DOM test environment).
// They pin what the user reads before deciding: the title, the session title,
// where it runs (the ssh host label, or "this computer" for a local session),
// the status it still shows, for how long it has been quiet, the enabled
// Cancel and Stop session buttons at rest, the error line only while an error
// is present, and both buttons disabled with the confirm button reading
// "Stopping…" while the stop is in flight. The dialog owns its clock (state
// initialised from Date.now and refreshed by an interval) and computes the
// inactivity label itself, so the render runs under fake timers with a fixed
// system time and the quiet time comes from the session's last transcript
// activity; static rendering never mounts effects, so it is the initial clock
// value these tests pin.

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { SessionsStuckSessionDialog } from '#src/renderer/src/ui-component/sessions/stuck-session-dialog'
import { SessionProviderMapper } from '#src/shared/business/enum/session-provider-mapper-enum'
import { SessionStatusMapper } from '#src/shared/business/enum/session-status-mapper-enum'
import { type SessionTranscriptStats } from '#src/shared/business/model/session-model'

const nowMs = 1700000000000

const createTranscriptStats = (params: { lastActivityAt: number }): SessionTranscriptStats => ({
  aiTitle: '',
  cacheCreationTokens: 0,
  cacheReadTokens: 0,
  gitBranch: '',
  inputTokens: 0,
  lastActivityAt: params.lastActivityAt,
  lastPrompt: '',
  model: '',
  outputTokens: 0,
  thinkingTokens: 0,
  userTurnsCount: 0,
  version: '',
})

const createStuckSession = (
  params: {
    hostId?: string
    hostLabel?: string
    lastActivityAt?: number
    status?: SessionStatusMapper
  } = {},
) => {
  return {
    cwd: '/repo/usage-pulse',
    hostId: params.hostId,
    hostLabel: params.hostLabel,
    kind: '',
    name: 'ralph: task-1-todo-skill',
    provider: SessionProviderMapper.OPENCODE,
    sessionId: 'ses_d756a814dffeIyptsHzYwcI08H',
    startedAt: 1797621382840,
    status: params.status ?? SessionStatusMapper.WAITING,
    transcript: createTranscriptStats({ lastActivityAt: params.lastActivityAt ?? nowMs - 2 * 3_600_000 }),
  }
}

const renderDialog = (params: {
  errorMessage?: string
  isStopping?: boolean
  session?: ReturnType<typeof createStuckSession>
}): string => {
  const { errorMessage = '', isStopping = false, session = createStuckSession() } = params

  return renderToStaticMarkup(
    createElement(SessionsStuckSessionDialog, {
      errorMessage,
      isStopping,
      onCancel: () => undefined,
      onConfirm: () => undefined,
      session,
    }),
  )
}

describe('SessionsStuckSessionDialog', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(nowMs)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('names the session, its host, its status and its quiet time', () => {
    const markup = renderDialog({
      session: createStuckSession({
        hostId: 'host-1',
        hostLabel: 'ssh://box',
        lastActivityAt: nowMs - 37 * 3_600_000,
      }),
    })

    expect(markup).toContain('Stop this session?')
    expect(markup).toContain('<strong>ralph: task-1-todo-skill</strong> on ssh://box still shows waiting for input')
    expect(markup).toContain('no activity for 1d 13h')
    expect(markup).not.toContain('settings-error')
  })

  it('falls back to this computer for a local session and names a working status', () => {
    const markup = renderDialog({
      session: createStuckSession({ status: SessionStatusMapper.BUSY }),
    })

    expect(markup).toContain('<strong>ralph: task-1-todo-skill</strong> on this computer still shows working')
  })

  it('offers an enabled Cancel and Stop session at rest', () => {
    const markup = renderDialog({})

    expect(markup).toContain('Cancel</button>')
    expect(markup).toContain('Stop session</button>')
    expect(markup).not.toContain('disabled')
  })

  it('shows the error line only while an error is present', () => {
    const markup = renderDialog({ errorMessage: 'HTTP 404 Not Found' })

    expect(markup).toContain('<p class="settings-error">HTTP 404 Not Found</p>')
  })

  it('disables both buttons and reads Stopping while the stop is in flight', () => {
    const markup = renderDialog({ isStopping: true })

    expect(markup).toContain('Stopping…</button>')
    expect(markup).not.toContain('Stop session</button>')
    expect(markup.match(/disabled/g)).toHaveLength(2)
  })
})
