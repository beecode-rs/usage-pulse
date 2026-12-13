// Supplements: ./opencode-parser-service.contract.yaml
// Covers: the field-level mapping of parseSessions that the contract yaml
// cannot express. The msh-test-contractor result matcher
// (ContractExpectAnyEqualStrategy -> objectUtil.stringifyOrNullUndefined)
// serializes results with JSON.stringify and a top-level key-filter replacer,
// so nested session objects and transcript stats collapse to opaque shapes and
// the yaml terms only assert session counts. These tests pin every mapped
// field, the transcript signal rules, the root visibility rules (never
// archived; active, waiting, carrying an active subagent, or recently updated
// inside a running tui directory), the subagent stacking (active children
// attach to their root as subagents, the root status rolls up over them and
// active orphans become standalone subagent sessions) and the
// parseRemoteEnvelope -> parseSessions composition of the ssh flow.

import { describe, expect, it } from 'vitest'

import { SessionsOpenCodeParserService } from '#src/main/business/service/sessions/opencode-parser-service'
import { constant } from '#src/main/util/constant'
import { SessionKindMapper } from '#src/shared/business/enum/session-kind-mapper-enum'
import { SessionProviderMapper } from '#src/shared/business/enum/session-provider-mapper-enum'
import { SessionStatusMapper } from '#src/shared/business/enum/session-status-mapper-enum'
import {
  type SessionInfo,
  type SessionSubagentInfo,
  type SessionTranscriptStats,
} from '#src/shared/business/model/session-model'

const liveRunningEntry = {
  id: 'ses_e96acc339ffegA84VkCje3KC7g',
  location: { directory: '/Users/milos/code/usage-pulse' },
  model: { id: 'glm-5.3' },
  time: { created: 1792768425216, updated: 1792768596239 },
  title: 'Opencode and SSH session provider support',
  tokens: { cache: { read: 532352, write: 0 }, input: 45483, output: 1454, reasoning: 3865 },
}

const expectedLiveRunningSession: SessionInfo = {
  cwd: '/Users/milos/code/usage-pulse',
  kind: '',
  name: 'Opencode and SSH session provider support',
  provider: SessionProviderMapper.OPENCODE,
  sessionId: 'ses_e96acc339ffegA84VkCje3KC7g',
  startedAt: 1792768425216,
  status: SessionStatusMapper.BUSY,
  transcript: {
    aiTitle: '',
    cacheCreationTokens: 0,
    cacheReadTokens: 532352,
    gitBranch: '',
    inputTokens: 45483,
    lastActivityAt: 1792768596239,
    lastPrompt: '',
    model: 'glm-5.3',
    outputTokens: 1454,
    thinkingTokens: 3865,
    userTurnsCount: 0,
    version: '',
  },
}

const nowMs = liveRunningEntry.time.updated + 60_000
const staleNowMs = liveRunningEntry.time.updated + constant.sessions.opencodeQuery.recentSessionWindowMs + 1

const liveParentEntry = {
  id: 'ses_parent',
  location: { directory: '/Users/milos/code/tmux-companion' },
  model: { id: 'glm-5.3' },
  time: { created: 1797089000000, updated: 1797090724807 },
  title: 'Clean TUI clipboard copy plan',
  tokens: { cache: { read: 532352, write: 0 }, input: 45483, output: 1454, reasoning: 3865 },
}

const liveChildEntry = {
  id: 'ses_child',
  parentID: 'ses_parent',
  agent: 'ts-implementer',
  title: 'Implement clean TUI clipboard copy plan',
  model: { id: 'glm-5.4', providerID: 'zai-coding-plan', variant: 'default' },
  time: { created: 1797089907126, updated: 1797090724807 },
  location: { directory: '/Users/milos/code/tmux-companion' },
  tokens: { cache: { read: 97280, write: 0 }, input: 7165, output: 1669, reasoning: 9 },
}

const expectedLiveParentTranscript: SessionTranscriptStats = {
  aiTitle: '',
  cacheCreationTokens: 0,
  cacheReadTokens: 532352,
  gitBranch: '',
  inputTokens: 45483,
  lastActivityAt: 1797090724807,
  lastPrompt: '',
  model: 'glm-5.3',
  outputTokens: 1454,
  thinkingTokens: 3865,
  userTurnsCount: 0,
  version: '',
}

const expectedLiveChildTranscript: SessionTranscriptStats = {
  aiTitle: '',
  cacheCreationTokens: 0,
  cacheReadTokens: 97280,
  gitBranch: '',
  inputTokens: 7165,
  lastActivityAt: 1797090724807,
  lastPrompt: '',
  model: 'glm-5.4',
  outputTokens: 1669,
  thinkingTokens: 9,
  userTurnsCount: 0,
  version: '',
}

const expectedLiveParentSession: SessionInfo = {
  cwd: '/Users/milos/code/tmux-companion',
  kind: '',
  name: 'Clean TUI clipboard copy plan',
  provider: SessionProviderMapper.OPENCODE,
  sessionId: 'ses_parent',
  startedAt: 1797089000000,
  status: SessionStatusMapper.BUSY,
  transcript: expectedLiveParentTranscript,
}

const expectedLiveChildSubagent: SessionSubagentInfo = {
  agent: 'ts-implementer',
  model: 'glm-5.4',
  name: 'Implement clean TUI clipboard copy plan',
  sessionId: 'ses_child',
  startedAt: 1797089907126,
  status: SessionStatusMapper.BUSY,
  updatedAt: 1797090724807,
}

const subagentNowMs = liveChildEntry.time.updated + 60_000
const subagentStaleNowMs = liveChildEntry.time.updated + constant.sessions.opencodeQuery.recentSessionWindowMs + 1

const buildChainLinkEntries = (params: { linkCount: number }): unknown[] => {
  const { linkCount } = params

  return Array.from({ length: linkCount }, (_, index) => {
    const linkIndex = index + 1

    return {
      ...liveChildEntry,
      id: `ses_link_${String(linkIndex)}`,
      parentID: linkIndex === 1 ? liveParentEntry.id : `ses_link_${String(linkIndex - 1)}`,
    }
  })
}

const parseSessions = (params: {
  active: unknown
  forms?: unknown[]
  nowMs: number
  permissions?: unknown[]
  sessions: unknown
  tuiDirectories?: string[]
}): SessionInfo[] => {
  return new SessionsOpenCodeParserService().parseSessions(params)
}

describe('SessionsOpenCodeParserService [contract supplement]', () => {
  it('maps a recently updated running session with the full transcript stats and no pid', () => {
    const sessions = parseSessions({
      active: { data: { ses_e96acc339ffegA84VkCje3KC7g: { type: 'running' } } },
      nowMs,
      sessions: { data: [liveRunningEntry] },
    })

    expect(sessions).toEqual([expectedLiveRunningSession])
    expect(Object.hasOwn(sessions[0] as object, 'pid')).toBe(false)
    expect(Object.hasOwn(sessions[0] as object, 'hostId')).toBe(false)
  })

  it('maps a recently updated session to idle when it is absent from the active envelope', () => {
    const sessions = parseSessions({
      active: { data: { ses_other: { type: 'running' } } },
      nowMs,
      sessions: { data: [liveRunningEntry] },
    })

    expect(sessions).toEqual([{ ...expectedLiveRunningSession, status: SessionStatusMapper.IDLE }])
  })

  it('keeps a stale session visible while it is actively running', () => {
    const sessions = parseSessions({
      active: { data: { ses_e96acc339ffegA84VkCje3KC7g: { type: 'running' } } },
      nowMs: staleNowMs,
      sessions: { data: [liveRunningEntry] },
    })

    expect(sessions).toEqual([expectedLiveRunningSession])
  })

  it('drops a stale idle session that left the recent window', () => {
    const sessions = parseSessions({
      active: { data: {} },
      nowMs: staleNowMs,
      sessions: { data: [liveRunningEntry] },
    })

    expect(sessions).toEqual([])
  })

  it('keeps a session with a finished outcome while it is recent or active', () => {
    const finishedButRecentEntry = {
      ...liveRunningEntry,
      id: 'ses_done_turn',
      outcome: 'succeeded',
      time: { created: 1792768425216, updated: nowMs - 60_000 },
    }

    const sessions = parseSessions({
      active: { data: {} },
      nowMs,
      sessions: { data: [finishedButRecentEntry] },
    })

    expect(sessions).toEqual([
      { ...expectedLiveRunningSession, sessionId: 'ses_done_turn', status: SessionStatusMapper.IDLE },
    ])
  })

  it('omits the transcript when the session has no model or token signal', () => {
    const sessions = parseSessions({
      active: { data: {} },
      nowMs,
      sessions: {
        data: [
          {
            id: 'ses_idle',
            location: { directory: '/tmp/other' },
            model: { id: '' },
            time: { created: nowMs - 120_000, updated: nowMs - 60_000 },
            title: '',
            tokens: { cache: { read: 0, write: 0 }, input: 0, output: 0, reasoning: 0 },
          },
        ],
      },
    })

    expect(sessions).toEqual([
      {
        cwd: '/tmp/other',
        kind: '',
        name: '',
        provider: SessionProviderMapper.OPENCODE,
        sessionId: 'ses_idle',
        startedAt: nowMs - 120_000,
        status: SessionStatusMapper.IDLE,
      },
    ])
    expect(Object.hasOwn(sessions[0] as object, 'transcript')).toBe(false)
  })

  it('defaults missing location, model, tokens and title fields', () => {
    const sessions = parseSessions({
      active: { data: { ses_minimal: { type: 'running' } } },
      nowMs: staleNowMs,
      sessions: { data: [{ id: 'ses_minimal', time: { created: 5 } }] },
    })

    expect(sessions).toEqual([
      {
        cwd: '',
        kind: '',
        name: '',
        provider: SessionProviderMapper.OPENCODE,
        sessionId: 'ses_minimal',
        startedAt: 5,
        status: SessionStatusMapper.BUSY,
      },
    ])
    expect(Object.hasOwn(sessions[0] as object, 'transcript')).toBe(false)
  })

  it('drops stale, archived and invalid sessions while keeping visible siblings', () => {
    const sessions = parseSessions({
      active: { data: { ses_e96acc339ffegA84VkCje3KC7g: { type: 'running' } } },
      nowMs: staleNowMs,
      sessions: {
        data: [
          liveRunningEntry,
          { ...liveRunningEntry, id: 'ses_stale', time: { created: 1792760000000, updated: 1792760000000 } },
          { ...liveRunningEntry, id: 'ses_archived', time: { archived: 1792769999999, created: 1, updated: 2 } },
          // an invalid archived stamp fails the time schema and drops the entry
          { ...liveRunningEntry, id: 'ses_bad_archived', time: { archived: null, created: 1 } },
          42,
          { ...liveRunningEntry, id: 4242 },
          { ...liveRunningEntry, id: 'ses_bad_created', time: { created: '3' } },
        ],
      },
    })

    expect(sessions).toEqual([expectedLiveRunningSession])
  })

  it('drops an idle subagent child while the top-level sibling survives', () => {
    const sessions = parseSessions({
      active: { data: { ses_e96acc339ffegA84VkCje3KC7g: { type: 'running' } } },
      nowMs: staleNowMs,
      sessions: {
        data: [
          liveRunningEntry,
          { ...liveRunningEntry, id: 'ses_subagent', parentID: 'ses_e96acc339ffegA84VkCje3KC7g' },
        ],
      },
    })

    expect(sessions).toEqual([expectedLiveRunningSession])
    expect(Object.hasOwn(sessions[0] as object, 'ownStatus')).toBe(false)
    expect(Object.hasOwn(sessions[0] as object, 'subagents')).toBe(false)
  })

  it('drops an archived subagent child even while it is active', () => {
    const sessions = parseSessions({
      active: { data: { ses_parent: { type: 'running' }, ses_child: { type: 'running' } } },
      nowMs: subagentNowMs,
      sessions: {
        data: [
          liveParentEntry,
          { ...liveChildEntry, time: { archived: 1797090000000, created: 1797089907126, updated: 1797090724807 } },
        ],
      },
    })

    expect(sessions).toEqual([expectedLiveParentSession])
    expect(Object.hasOwn(sessions[0] as object, 'ownStatus')).toBe(false)
    expect(Object.hasOwn(sessions[0] as object, 'subagents')).toBe(false)
  })

  it('attaches an active subagent child to its root with the full subagent mapping', () => {
    const sessions = parseSessions({
      active: { data: { ses_parent: { type: 'running' }, ses_child: { type: 'running' } } },
      nowMs: subagentNowMs,
      sessions: { data: [liveParentEntry, liveChildEntry] },
    })

    expect(sessions).toEqual([
      { ...expectedLiveParentSession, ownStatus: SessionStatusMapper.BUSY, subagents: [expectedLiveChildSubagent] },
    ])
  })

  it('omits the subagent updatedAt key when the child entry has no time.updated', () => {
    const sessions = parseSessions({
      active: { data: { ses_parent: { type: 'running' }, ses_child: { type: 'running' } } },
      nowMs: subagentNowMs,
      sessions: { data: [liveParentEntry, { ...liveChildEntry, time: { created: 1797089907126 } }] },
    })

    expect(sessions[0]?.subagents).toEqual([{ ...expectedLiveChildSubagent, updatedAt: undefined }])
    expect(Object.hasOwn(sessions[0]?.subagents?.[0] as object, 'updatedAt')).toBe(false)
  })

  it('defaults a missing or null subagent agent to an empty string', () => {
    const { agent: _childAgent, ...childWithoutAgent } = liveChildEntry
    const nullAgentChild = {
      ...liveChildEntry,
      id: 'ses_null_agent',
      agent: null,
      time: { created: 1797089907127, updated: 1797090724807 },
    }
    const sessions = parseSessions({
      active: {
        data: {
          ses_child: { type: 'running' },
          ses_null_agent: { type: 'running' },
          ses_parent: { type: 'running' },
        },
      },
      nowMs: subagentNowMs,
      sessions: { data: [liveParentEntry, childWithoutAgent, nullAgentChild] },
    })

    expect(sessions).toEqual([
      {
        ...expectedLiveParentSession,
        ownStatus: SessionStatusMapper.BUSY,
        status: SessionStatusMapper.BUSY,
        subagents: [
          { ...expectedLiveChildSubagent, agent: '' },
          { ...expectedLiveChildSubagent, agent: '', sessionId: 'ses_null_agent', startedAt: 1797089907127 },
        ],
      },
    ])
  })

  it('rolls an idle stale root up to busy while its subagent runs and keeps it visible', () => {
    const sessions = parseSessions({
      active: { data: { ses_child: { type: 'running' } } },
      nowMs: subagentStaleNowMs,
      sessions: { data: [liveParentEntry, liveChildEntry] },
    })

    expect(sessions).toEqual([
      {
        ...expectedLiveParentSession,
        ownStatus: SessionStatusMapper.IDLE,
        status: SessionStatusMapper.BUSY,
        subagents: [expectedLiveChildSubagent],
      },
    ])
  })

  it('drops the stale root again once its subagent goes idle', () => {
    const sessions = parseSessions({
      active: { data: {} },
      nowMs: subagentStaleNowMs,
      sessions: { data: [liveParentEntry, liveChildEntry] },
    })

    expect(sessions).toEqual([])
  })

  it('keeps a recent root outside every tui directory visible while its subagent runs', () => {
    const sessions = parseSessions({
      active: { data: { ses_child: { type: 'running' } } },
      nowMs: subagentNowMs,
      sessions: { data: [liveParentEntry, liveChildEntry] },
      tuiDirectories: ['/Users/milos/code/elsewhere'],
    })

    expect(sessions).toEqual([
      {
        ...expectedLiveParentSession,
        ownStatus: SessionStatusMapper.IDLE,
        status: SessionStatusMapper.BUSY,
        subagents: [expectedLiveChildSubagent],
      },
    ])
  })

  it('drops the recent root outside every tui directory once its subagent goes idle', () => {
    const sessions = parseSessions({
      active: { data: {} },
      nowMs: subagentNowMs,
      sessions: { data: [liveParentEntry, liveChildEntry] },
      tuiDirectories: ['/Users/milos/code/elsewhere'],
    })

    expect(sessions).toEqual([])
  })

  it('rolls a busy root up to waiting when a subagent waits, listing the waiting subagent first', () => {
    const busyChild = {
      ...liveChildEntry,
      id: 'ses_child_busy',
      time: { created: 1797089800000, updated: 1797090724807 },
    }
    const waitingChild = {
      ...liveChildEntry,
      id: 'ses_child_wait',
      time: { created: 1797089950000, updated: 1797090724807 },
    }
    const sessions = parseSessions({
      active: { data: { ses_parent: { type: 'running' }, ses_child_busy: { type: 'running' } } },
      forms: [{ sessionID: 'ses_child_wait' }],
      nowMs: subagentNowMs,
      sessions: { data: [liveParentEntry, busyChild, waitingChild] },
    })

    expect(sessions).toEqual([
      {
        ...expectedLiveParentSession,
        ownStatus: SessionStatusMapper.BUSY,
        status: SessionStatusMapper.WAITING,
        subagents: [
          {
            ...expectedLiveChildSubagent,
            sessionId: 'ses_child_wait',
            startedAt: 1797089950000,
            status: SessionStatusMapper.WAITING,
          },
          { ...expectedLiveChildSubagent, sessionId: 'ses_child_busy', startedAt: 1797089800000 },
        ],
      },
    ])
  })

  it('rolls an idle root up to waiting when its only subagent waits', () => {
    const waitingChild = {
      ...liveChildEntry,
      id: 'ses_child_wait',
      time: { created: 1797089950000, updated: 1797090724807 },
    }
    const sessions = parseSessions({
      active: { data: {} },
      forms: [{ sessionID: 'ses_child_wait' }],
      nowMs: subagentNowMs,
      sessions: { data: [liveParentEntry, waitingChild] },
    })

    expect(sessions).toEqual([
      {
        ...expectedLiveParentSession,
        ownStatus: SessionStatusMapper.IDLE,
        status: SessionStatusMapper.WAITING,
        subagents: [
          {
            ...expectedLiveChildSubagent,
            sessionId: 'ses_child_wait',
            startedAt: 1797089950000,
            status: SessionStatusMapper.WAITING,
          },
        ],
      },
    ])
  })

  it('marks a subagent waiting through a pending permission request', () => {
    const sessions = parseSessions({
      active: { data: { ses_child: { type: 'running' } } },
      nowMs: subagentNowMs,
      permissions: [{ action: 'bash', sessionID: 'ses_child' }],
      sessions: { data: [liveParentEntry, liveChildEntry] },
    })

    expect(sessions).toEqual([
      {
        ...expectedLiveParentSession,
        ownStatus: SessionStatusMapper.IDLE,
        status: SessionStatusMapper.WAITING,
        subagents: [{ ...expectedLiveChildSubagent, status: SessionStatusMapper.WAITING }],
      },
    ])
  })

  it('attaches a grandchild under the root through an idle middle child', () => {
    const middleChild = {
      ...liveChildEntry,
      id: 'ses_middle',
      time: { created: 1797089500000, updated: 1797090724807 },
    }
    const sessions = parseSessions({
      active: { data: { ses_grandchild: { type: 'running' } } },
      nowMs: subagentStaleNowMs,
      sessions: {
        data: [liveParentEntry, middleChild, { ...liveChildEntry, id: 'ses_grandchild', parentID: 'ses_middle' }],
      },
    })

    expect(sessions).toEqual([
      {
        ...expectedLiveParentSession,
        ownStatus: SessionStatusMapper.IDLE,
        status: SessionStatusMapper.BUSY,
        subagents: [{ ...expectedLiveChildSubagent, sessionId: 'ses_grandchild' }],
      },
    ])
  })

  it('attaches both the active middle child and the grandchild under the root', () => {
    const middleChild = {
      ...liveChildEntry,
      id: 'ses_middle',
      time: { created: 1797089500000, updated: 1797090724807 },
    }
    const sessions = parseSessions({
      active: { data: { ses_middle: { type: 'running' }, ses_grandchild: { type: 'running' } } },
      nowMs: subagentNowMs,
      sessions: {
        data: [liveParentEntry, middleChild, { ...liveChildEntry, id: 'ses_grandchild', parentID: 'ses_middle' }],
      },
    })

    expect(sessions).toEqual([
      {
        ...expectedLiveParentSession,
        ownStatus: SessionStatusMapper.IDLE,
        status: SessionStatusMapper.BUSY,
        subagents: [
          { ...expectedLiveChildSubagent, sessionId: 'ses_middle', startedAt: 1797089500000 },
          { ...expectedLiveChildSubagent, sessionId: 'ses_grandchild' },
        ],
      },
    ])
  })

  it('stacks the deepest child under its root at the longest chain that resolves', () => {
    const linkCount = constant.sessions.opencodeQuery.maxParentDepth
    const leafId = `ses_link_${String(linkCount)}`
    const sessions = parseSessions({
      active: { data: { [leafId]: { type: 'running' } } },
      nowMs: subagentStaleNowMs,
      sessions: { data: [liveParentEntry, ...buildChainLinkEntries({ linkCount })] },
    })

    expect(sessions).toEqual([
      {
        ...expectedLiveParentSession,
        ownStatus: SessionStatusMapper.IDLE,
        status: SessionStatusMapper.BUSY,
        subagents: [{ ...expectedLiveChildSubagent, sessionId: leafId }],
      },
    ])
  })

  it('promotes the deepest child to an orphan one level past the depth cap', () => {
    const linkCount = constant.sessions.opencodeQuery.maxParentDepth + 1
    const leafId = `ses_link_${String(linkCount)}`
    const sessions = parseSessions({
      active: { data: { [leafId]: { type: 'running' } } },
      nowMs: subagentStaleNowMs,
      sessions: { data: [liveParentEntry, ...buildChainLinkEntries({ linkCount })] },
    })

    expect(sessions).toEqual([
      {
        cwd: '/Users/milos/code/tmux-companion',
        kind: SessionKindMapper.SUBAGENT,
        name: 'Implement clean TUI clipboard copy plan',
        provider: SessionProviderMapper.OPENCODE,
        sessionId: leafId,
        startedAt: 1797089907126,
        status: SessionStatusMapper.BUSY,
        transcript: expectedLiveChildTranscript,
      },
    ])
  })

  it('terminates a parent cycle by promoting both active members to standalone sessions', () => {
    const cycleEntryA = {
      ...liveChildEntry,
      id: 'ses_cycle_a',
      parentID: 'ses_cycle_b',
      title: 'Cycle A',
      location: { directory: '/Users/milos/code/cycle-a' },
      time: { created: 1797089800000, updated: 1797090724807 },
    }
    const cycleEntryB = {
      ...liveChildEntry,
      id: 'ses_cycle_b',
      parentID: 'ses_cycle_a',
      title: 'Cycle B',
      location: { directory: '/Users/milos/code/cycle-b' },
      time: { created: 1797089900000, updated: 1797090724807 },
    }
    const sessions = parseSessions({
      active: { data: { ses_cycle_a: { type: 'running' }, ses_cycle_b: { type: 'running' } } },
      nowMs: subagentNowMs,
      sessions: { data: [cycleEntryA, cycleEntryB] },
    })

    expect(sessions).toEqual([
      {
        cwd: '/Users/milos/code/cycle-a',
        kind: SessionKindMapper.SUBAGENT,
        name: 'Cycle A',
        provider: SessionProviderMapper.OPENCODE,
        sessionId: 'ses_cycle_a',
        startedAt: 1797089800000,
        status: SessionStatusMapper.BUSY,
        transcript: expectedLiveChildTranscript,
      },
      {
        cwd: '/Users/milos/code/cycle-b',
        kind: SessionKindMapper.SUBAGENT,
        name: 'Cycle B',
        provider: SessionProviderMapper.OPENCODE,
        sessionId: 'ses_cycle_b',
        startedAt: 1797089900000,
        status: SessionStatusMapper.BUSY,
        transcript: expectedLiveChildTranscript,
      },
    ])
  })

  it('terminates a cycle that excludes the starting child by promoting it to a standalone session', () => {
    const cycleEntryA = {
      ...liveChildEntry,
      id: 'ses_cycle_a',
      parentID: 'ses_cycle_b',
      title: 'Cycle A',
      time: { created: 1797089700000, updated: 1797090724807 },
    }
    const cycleEntryB = {
      ...liveChildEntry,
      id: 'ses_cycle_b',
      parentID: 'ses_cycle_a',
      title: 'Cycle B',
      time: { created: 1797089800000, updated: 1797090724807 },
    }
    const activeChild = {
      ...liveChildEntry,
      id: 'ses_cycle_c',
      parentID: 'ses_cycle_b',
      title: 'Active child',
      time: { created: 1797089900000, updated: 1797090724807 },
    }
    const sessions = parseSessions({
      active: { data: { ses_cycle_c: { type: 'running' } } },
      nowMs: subagentNowMs,
      sessions: { data: [cycleEntryA, cycleEntryB, activeChild] },
    })

    expect(sessions).toEqual([
      {
        cwd: '/Users/milos/code/tmux-companion',
        kind: SessionKindMapper.SUBAGENT,
        name: 'Active child',
        provider: SessionProviderMapper.OPENCODE,
        sessionId: 'ses_cycle_c',
        startedAt: 1797089900000,
        status: SessionStatusMapper.BUSY,
        transcript: expectedLiveChildTranscript,
      },
    ])
  })

  it('terminates a self-parented active entry by promoting it to a standalone session', () => {
    const selfParentedEntry = {
      ...liveChildEntry,
      id: 'ses_self',
      parentID: 'ses_self',
      title: 'Self parented',
    }
    const sessions = parseSessions({
      active: { data: { ses_self: { type: 'running' } } },
      nowMs: subagentNowMs,
      sessions: { data: [selfParentedEntry] },
    })

    expect(sessions).toEqual([
      {
        cwd: '/Users/milos/code/tmux-companion',
        kind: SessionKindMapper.SUBAGENT,
        name: 'Self parented',
        provider: SessionProviderMapper.OPENCODE,
        sessionId: 'ses_self',
        startedAt: 1797089907126,
        status: SessionStatusMapper.BUSY,
        transcript: expectedLiveChildTranscript,
      },
    ])
  })

  it('drops an active child whose ancestor is archived', () => {
    const sessions = parseSessions({
      active: { data: { ses_child: { type: 'running' } } },
      nowMs: subagentNowMs,
      sessions: {
        data: [
          {
            ...liveParentEntry,
            time: { archived: 1797090000000, created: 1797089000000, updated: 1797090724807 },
          },
          liveChildEntry,
        ],
      },
    })

    expect(sessions).toEqual([])
  })

  it('drops a busy grandchild under an archived intermediate child', () => {
    const archivedMiddle = {
      ...liveChildEntry,
      id: 'ses_middle',
      parentID: 'ses_parent',
      time: { archived: 1797090000000, created: 1797089500000, updated: 1797090724807 },
    }
    const sessions = parseSessions({
      active: { data: { ses_parent: { type: 'running' }, ses_grandchild: { type: 'running' } } },
      nowMs: subagentNowMs,
      sessions: {
        data: [liveParentEntry, archivedMiddle, { ...liveChildEntry, id: 'ses_grandchild', parentID: 'ses_middle' }],
      },
    })

    expect(sessions).toEqual([expectedLiveParentSession])
    expect(Object.hasOwn(sessions[0] as object, 'ownStatus')).toBe(false)
    expect(Object.hasOwn(sessions[0] as object, 'subagents')).toBe(false)
  })

  it('promotes an active child with a missing parent to a standalone subagent session', () => {
    const sessions = parseSessions({
      active: { data: { ses_child: { type: 'running' } } },
      nowMs: subagentNowMs,
      sessions: { data: [{ ...liveChildEntry, parentID: 'ses_ghost' }] },
    })

    expect(sessions).toEqual([
      {
        cwd: '/Users/milos/code/tmux-companion',
        kind: SessionKindMapper.SUBAGENT,
        name: 'Implement clean TUI clipboard copy plan',
        provider: SessionProviderMapper.OPENCODE,
        sessionId: 'ses_child',
        startedAt: 1797089907126,
        status: SessionStatusMapper.BUSY,
        transcript: expectedLiveChildTranscript,
      },
    ])
    expect(Object.hasOwn(sessions[0] as object, 'ownStatus')).toBe(false)
    expect(Object.hasOwn(sessions[0] as object, 'subagents')).toBe(false)
  })

  it('orders subagents waiting first then by startedAt then sessionId, with roots before orphans', () => {
    const rootB = { ...liveParentEntry, id: 'ses_root_b', title: 'Root B' }
    const waitingChild = {
      ...liveChildEntry,
      id: 'ses_w',
      time: { created: 1797089990000, updated: 1797090724807 },
    }
    const tieChildA = {
      ...liveChildEntry,
      id: 'ses_a',
      time: { created: 1797089850000, updated: 1797090724807 },
    }
    const tieChildZ = {
      ...liveChildEntry,
      id: 'ses_z',
      time: { created: 1797089850000, updated: 1797090724807 },
    }
    const lateChild = {
      ...liveChildEntry,
      id: 'ses_late',
      time: { created: 1797089907126, updated: 1797090724807 },
    }
    const orphanChild = {
      ...liveChildEntry,
      id: 'ses_orphan',
      parentID: 'ses_ghost',
      time: { created: 1797089000000, updated: 1797090724807 },
    }
    const sessions = parseSessions({
      active: {
        data: {
          ses_a: { type: 'running' },
          ses_late: { type: 'running' },
          ses_orphan: { type: 'running' },
          ses_root_b: { type: 'running' },
          ses_z: { type: 'running' },
        },
      },
      forms: [{ sessionID: 'ses_w' }],
      nowMs: subagentStaleNowMs,
      sessions: {
        data: [orphanChild, liveParentEntry, waitingChild, tieChildZ, tieChildA, lateChild, rootB],
      },
    })

    expect(sessions.map((session) => session.sessionId)).toEqual(['ses_parent', 'ses_root_b', 'ses_orphan'])
    expect(sessions[0]?.subagents?.map((subagent) => subagent.sessionId)).toEqual([
      'ses_w',
      'ses_a',
      'ses_z',
      'ses_late',
    ])
    expect(sessions[0]?.status).toBe(SessionStatusMapper.WAITING)
    expect(sessions[0]?.ownStatus).toBe(SessionStatusMapper.IDLE)
    expect(sessions[1]?.status).toBe(SessionStatusMapper.BUSY)
    expect(sessions[2]?.kind).toBe(SessionKindMapper.SUBAGENT)
  })

  it('stacks an active subagent child under its parent through the remote envelope', () => {
    const parser = new SessionsOpenCodeParserService()
    const stdout = [
      `{"data":[${JSON.stringify(liveParentEntry)},${JSON.stringify(liveChildEntry)}]}`,
      constant.sessions.ssh.openCodeEnvelopeMarker,
      `{"data":{"ses_child":{"type":"running"}}}`,
      constant.sessions.ssh.openCodeEnvelopeMarker,
      '[]',
      constant.sessions.ssh.openCodeEnvelopeMarker,
      '[]',
      constant.sessions.ssh.openCodeEnvelopeMarker,
      liveParentEntry.location.directory,
    ].join('\n')

    const envelope = parser.parseRemoteEnvelope({ stdout })
    const sessions = parser.parseSessions({ ...envelope, nowMs: subagentStaleNowMs })

    expect(sessions).toEqual([
      {
        ...expectedLiveParentSession,
        ownStatus: SessionStatusMapper.IDLE,
        status: SessionStatusMapper.BUSY,
        subagents: [expectedLiveChildSubagent],
      },
    ])
  })

  it('rolls the parent up to waiting when the envelope form section waits on the child', () => {
    const parser = new SessionsOpenCodeParserService()
    const stdout = [
      `{"data":[${JSON.stringify(liveParentEntry)},${JSON.stringify(liveChildEntry)}]}`,
      constant.sessions.ssh.openCodeEnvelopeMarker,
      `{"data":{"ses_child":{"type":"running"},"ses_parent":{"type":"running"}}}`,
      constant.sessions.ssh.openCodeEnvelopeMarker,
      `[{"data":[{"metadata":{"kind":"question"},"sessionID":"ses_child","title":"Questions"}]}]`,
      constant.sessions.ssh.openCodeEnvelopeMarker,
      '[]',
      constant.sessions.ssh.openCodeEnvelopeMarker,
      liveParentEntry.location.directory,
    ].join('\n')

    const envelope = parser.parseRemoteEnvelope({ stdout })
    const sessions = parser.parseSessions({ ...envelope, nowMs: subagentNowMs })

    expect(sessions).toEqual([
      {
        ...expectedLiveParentSession,
        ownStatus: SessionStatusMapper.BUSY,
        status: SessionStatusMapper.WAITING,
        subagents: [{ ...expectedLiveChildSubagent, status: SessionStatusMapper.WAITING }],
      },
    ])
  })

  it('builds a transcript from token signal alone with an empty model', () => {
    const sessions = parseSessions({
      active: { data: {} },
      nowMs,
      sessions: {
        data: [
          {
            id: 'ses_tokens_only',
            model: { id: '' },
            time: { created: nowMs - 120_000, updated: nowMs - 60_000 },
            tokens: { cache: { read: 0, write: 0 }, input: 5, output: 0, reasoning: 0 },
          },
        ],
      },
    })

    expect(sessions[0]?.transcript).toEqual({
      aiTitle: '',
      cacheCreationTokens: 0,
      cacheReadTokens: 0,
      gitBranch: '',
      inputTokens: 5,
      lastActivityAt: nowMs - 60_000,
      lastPrompt: '',
      model: '',
      outputTokens: 0,
      thinkingTokens: 0,
      userTurnsCount: 0,
      version: '',
    })
  })

  it('builds a transcript from model signal alone with zero tokens', () => {
    const sessions = parseSessions({
      active: { data: {} },
      nowMs,
      sessions: {
        data: [
          {
            id: 'ses_model_only',
            model: { id: 'glm-5.3' },
            time: { created: nowMs - 120_000, updated: nowMs - 60_000 },
            tokens: { cache: { read: 0, write: 0 }, input: 0, output: 0, reasoning: 0 },
          },
        ],
      },
    })

    expect(sessions[0]?.transcript).toEqual({
      aiTitle: '',
      cacheCreationTokens: 0,
      cacheReadTokens: 0,
      gitBranch: '',
      inputTokens: 0,
      lastActivityAt: nowMs - 60_000,
      lastPrompt: '',
      model: 'glm-5.3',
      outputTokens: 0,
      thinkingTokens: 0,
      userTurnsCount: 0,
      version: '',
    })
  })

  it('defaults a missing cache block to zero cache tokens', () => {
    const sessions = parseSessions({
      active: { data: {} },
      nowMs,
      sessions: {
        data: [
          {
            id: 'ses_no_cache',
            model: { id: 'glm-5.3' },
            time: { created: nowMs - 120_000, updated: nowMs - 60_000 },
            tokens: { input: 5 },
          },
        ],
      },
    })

    expect(sessions[0]?.transcript?.cacheCreationTokens).toBe(0)
    expect(sessions[0]?.transcript?.cacheReadTokens).toBe(0)
    expect(sessions[0]?.transcript?.inputTokens).toBe(5)
  })

  it('drops lastActivityAt when time.updated is present but invalid', () => {
    const sessions = parseSessions({
      active: { data: { ses_bad_updated: { type: 'running' } } },
      nowMs,
      sessions: {
        data: [{ id: 'ses_bad_updated', model: { id: 'glm-5.3' }, time: { created: 1, updated: 'oops' } }],
      },
    })

    expect(sessions[0]?.transcript).toBeDefined()
    expect(sessions[0]?.transcript?.lastActivityAt).toBeUndefined()
  })

  it('keeps a recent idle session visible while its directory hosts a running tui', () => {
    const sessions = parseSessions({
      active: { data: {} },
      nowMs,
      sessions: { data: [liveRunningEntry] },
      tuiDirectories: ['/Users/milos/code/usage-pulse'],
    })

    expect(sessions).toEqual([{ ...expectedLiveRunningSession, status: SessionStatusMapper.IDLE }])
  })

  it('keeps a recent idle session visible inside a nested directory of a running tui', () => {
    const sessions = parseSessions({
      active: { data: {} },
      nowMs,
      sessions: {
        data: [{ ...liveRunningEntry, location: { directory: '/Users/milos/code/usage-pulse/sub' } }],
      },
      tuiDirectories: ['/Users/milos/code/usage-pulse'],
    })

    expect(sessions).toEqual([
      { ...expectedLiveRunningSession, cwd: '/Users/milos/code/usage-pulse/sub', status: SessionStatusMapper.IDLE },
    ])
  })

  it('drops a recent idle session when its directory hosts no running tui', () => {
    const sessions = parseSessions({
      active: { data: {} },
      nowMs,
      sessions: { data: [liveRunningEntry] },
      tuiDirectories: ['/Users/milos/elsewhere'],
    })

    expect(sessions).toEqual([])
  })

  it('marks a session waiting when a question form is pending for it', () => {
    const sessions = parseSessions({
      active: { data: { ses_e96acc339ffegA84VkCje3KC7g: { type: 'running' } } },
      forms: [
        {
          metadata: { kind: 'question' },
          sessionID: liveRunningEntry.id,
          title: 'Questions',
        },
      ],
      nowMs,
      sessions: { data: [liveRunningEntry] },
    })

    expect(sessions).toEqual([{ ...expectedLiveRunningSession, status: SessionStatusMapper.WAITING }])
  })

  it('marks a session waiting when it has a pending permission request', () => {
    const sessions = parseSessions({
      active: { data: {} },
      nowMs,
      permissions: [{ action: 'bash', sessionID: liveRunningEntry.id }],
      sessions: { data: [liveRunningEntry] },
    })

    expect(sessions).toEqual([{ ...expectedLiveRunningSession, status: SessionStatusMapper.WAITING }])
  })

  it('resolves waiting over busy when a running session also has a pending permission request', () => {
    const sessions = parseSessions({
      active: { data: { ses_e96acc339ffegA84VkCje3KC7g: { type: 'running' } } },
      nowMs,
      permissions: [{ action: 'bash', sessionID: liveRunningEntry.id }],
      sessions: { data: [liveRunningEntry] },
    })

    expect(sessions).toEqual([{ ...expectedLiveRunningSession, status: SessionStatusMapper.WAITING }])
  })

  it('tolerates junk waiting payloads without throwing', () => {
    const sessions = parseSessions({
      active: { data: { ses_e96acc339ffegA84VkCje3KC7g: { type: 'running' } } },
      forms: [42, 'nope'],
      nowMs: staleNowMs,
      permissions: [{ sessionID: 7 }],
      sessions: { data: [liveRunningEntry] },
    })

    expect(sessions).toEqual([expectedLiveRunningSession])
  })

  it('feeds the remote envelope through parseSessions end to end', () => {
    const parser = new SessionsOpenCodeParserService()
    const staleEntry = {
      ...liveRunningEntry,
      id: 'ses_stale',
      time: { created: 1792760000000, updated: 1792760000000 },
    }
    const otherDirectoryEntry = {
      ...liveRunningEntry,
      id: 'ses_other_dir',
      location: { directory: '/tmp/other' },
      time: { created: staleNowMs - 120_000, updated: staleNowMs - 60_000 },
      title: 'Elsewhere',
    }
    const tuiIdleEntry = {
      ...liveRunningEntry,
      id: 'ses_tui_idle',
      time: { created: staleNowMs - 120_000, updated: staleNowMs - 60_000 },
      title: 'Idle in tui',
    }
    const quizEntry = {
      ...liveRunningEntry,
      id: 'ses_quiz',
      time: { created: 1792760000002, updated: 1792760000002 },
      title: 'Quiz question',
    }
    const stdout = [
      `{"data":[${JSON.stringify(liveRunningEntry)},${JSON.stringify(staleEntry)},${JSON.stringify(otherDirectoryEntry)},${JSON.stringify(tuiIdleEntry)},${JSON.stringify(quizEntry)}]}`,
      constant.sessions.ssh.openCodeEnvelopeMarker,
      `{"data":{"${liveRunningEntry.id}":{"type":"running"},"ses_quiz":{"type":"running"}}}`,
      constant.sessions.ssh.openCodeEnvelopeMarker,
      `[{"data":[]},{"data":[{"metadata":{"kind":"question"},"sessionID":"ses_quiz","title":"Questions"}]}]`,
      constant.sessions.ssh.openCodeEnvelopeMarker,
      '[]',
      constant.sessions.ssh.openCodeEnvelopeMarker,
      liveRunningEntry.location.directory,
    ].join('\n')

    const envelope = parser.parseRemoteEnvelope({ stdout })
    const sessions = parser.parseSessions({ ...envelope, nowMs: staleNowMs })

    expect(sessions).toEqual([
      expectedLiveRunningSession,
      {
        ...expectedLiveRunningSession,
        name: 'Idle in tui',
        sessionId: 'ses_tui_idle',
        startedAt: staleNowMs - 120_000,
        status: SessionStatusMapper.IDLE,
        transcript: { ...expectedLiveRunningSession.transcript, lastActivityAt: staleNowMs - 60_000 },
      },
      {
        ...expectedLiveRunningSession,
        name: 'Quiz question',
        sessionId: 'ses_quiz',
        startedAt: 1792760000002,
        status: SessionStatusMapper.WAITING,
        transcript: { ...expectedLiveRunningSession.transcript, lastActivityAt: 1792760000002 },
      },
    ])
  })

  it('parses the stopped-service envelope to no sessions', () => {
    const parser = new SessionsOpenCodeParserService()
    const stdout = [
      '{"data":[]}',
      constant.sessions.ssh.openCodeEnvelopeMarker,
      '{"data":{}}',
      constant.sessions.ssh.openCodeEnvelopeMarker,
      '[]',
      constant.sessions.ssh.openCodeEnvelopeMarker,
      '[]',
      constant.sessions.ssh.openCodeEnvelopeMarker,
    ].join('\n')
    const envelope = parser.parseRemoteEnvelope({ stdout })
    const sessions = parser.parseSessions({ ...envelope, nowMs })

    expect(sessions).toEqual([])
  })
})
