# [tech-spec] OpenCode Subagent Sessions & Stacked Session Cards

## 1. Problem Statement & Goals

Currently, Usage Pulse only displays top-level sessions for Claude Code and OpenCode. In `src/main/business/service/sessions/opencode-parser-service.ts`, all OpenCode child sessions are explicitly dropped (`entry.parentID !== undefined`).

This creates three user-facing gaps when OpenCode runs subagents in the background:

1. **Invisible background work**: Users cannot see that subagents are actively running, how many are active, or what each subagent is working on.
2. **False "finished" signals**: When a main OpenCode session finishes its own turn and goes idle while background subagents continue running, Usage Pulse marks the session as `IDLE`, plays the session-finished sound, triggers the finished pulse animation, and emits a premature `session-finished` event to mobile clients.
3. **Missed waiting prompts**: If a subagent pauses for a permission prompt or question form, the waiting signal is discarded along with the child session, so no purple waiting pulse, audio cue, or sidebar status dot appears.

### Goals

- Surface active OpenCode subagent sessions (both local and remote SSH) grouped under their parent session.
- Visually represent any session with active background subagents as a **stacked card block** on both the Sessions page and the Dashboard.
- Display the **active subagent count** clearly on the collapsed card, and let the user **expand the stack** to see each active subagent's live status, agent role, and one-sentence title/description of what it is working on.
- Roll up subagent status into the parent session's effective status so sounds, pulses, sidebar status dots, and mobile notifications reflect actual background activity.
- Keep Claude Code sessions, idle OpenCode sessions without active subagents, and existing mobile companion clients 100% backward compatible.

---

## 2. Live OpenCode API Findings

Inspection of the live OpenCode daemon (`opencode api GET /api/session` and `GET /api/session/active`) confirms that all required subagent metadata is already exposed by OpenCode without requiring new endpoints:

- **`GET /api/session`** returns `{ data: OpenCodeSessionEntry[], cursor }`, ordered by `time.updated` descending:
  - Default page size is `50`, and `?limit=N` (for example `?limit=100`) is supported. In active usage, more than half of recent entries can be subagent child sessions (e.g. 104 of 200 entries), so bumping the query limit prevents active parents or children from falling off the first page.
  - Subagent entries include:
    - `id`: child session ID (e.g. `ses_d95182e4effe4BDGOupAK1TR5D`)
    - `parentID`: parent session ID (e.g. `ses_d9518a6d4ffen630R0Da85QYzK`)
    - `title`: short task sentence/title passed when spawning the subagent (e.g. `"Implement clean TUI clipboard copy plan"`, `"Find tmux-companion clipboard write"`). In the observed data it is the short description the spawner gave the subagent (a few words), not its prompt text.
    - `agent`: subagent role name (e.g. `"ts-implementer"`, `"code-explorer"`, `"ts-reviewer"`)
    - `model`: `{ id, providerID, variant }`
    - `tokens`: `{ input, output, reasoning, cache: { read, write } }`
    - `time`: `{ created, updated, busy, idle, archived? }`
    - `location`: `{ directory }`
- **`GET /api/session/active`** returns `{ data: Record<sessionId, { type: string }> }`, which includes **all currently running subagent session IDs**, even when the parent session is idle.
- **`GET /api/session/:id/form`** and **`GET /api/session/:id/permission`** are already polled for every session ID in `/api/session/active` in both `SessionsOpenCodeQueryService` (local) and `constant.sessions.ssh.remoteOpenCodeSessionsCommand` (remote SSH). Waiting state for active subagents is therefore already collected in `forms` and `permissions`.

---

## 3. Key Architectural Decisions

### 3.1 Nested `subagents` on Parent `SessionInfo` (Chosen) vs Flat List

| Aspect | Nested `subagents?: SessionSubagentInfo[]` (Recommended) | Flat `SessionInfo[]` with `parentSessionId` |
|---|---|---|
| Sound & finished pulse (`AppShell`) | Works cleanly out of the box via rolled-up status; no spam per subagent | Requires rewriting transition detection across every consumer |
| Mobile companion API | Fully backward compatible; existing mobile clients ignore unknown optional fields and automatically benefit from rolled-up status | Breaks existing mobile clients by showing flat subagent cards and spamming notifications |
| SSH host merge & sorting | Subagents attach before host merging; zero cross-host `parentID` collisions; `sortSessions` stays simple | Requires host-namespaced re-grouping in UI and special sort logic |
| UI rendering | Card receives `session.subagents` directly on both Sessions page and Dashboard | Both pages must re-group flat arrays and handle orphan reconciliation in React |

**Decision**: Attach active subagents directly to their root `SessionInfo` via an optional `subagents?: SessionSubagentInfo[]` property. Omit `subagents` when there are no active subagents so idle OpenCode sessions and all Claude Code sessions keep their exact current payload shape.

### 3.2 Effective Status Roll-Up & `ownStatus`

When a parent session has active subagents, its top-level `status` becomes the **effective status** of the whole session tree using strict precedence:

1. `WAITING`: if the parent OR any active subagent is `WAITING` (pending form or permission).
2. `BUSY`: else if the parent OR any active subagent is `BUSY`.
3. `IDLE`: otherwise (when parent and all subagents are idle).

When `subagents` is present and non-empty, `SessionInfo` also carries `ownStatus?: SessionStatusMapper` (the parent's own direct status before roll-up). This lets the UI explain why a card shows `Working` when the main session is idle and waiting on background subagents.

Benefits:
- No false `BUSY -> IDLE` finished sound or finished pulse while subagents are still running.
- Single clean finished sound and pulse when the parent and all its subagents complete.
- Immediate waiting pulse, waiting sound, sidebar purple dot, and mobile `session-waiting` event whenever any subagent needs input.

### 3.3 Active-Only Subagents in the Stack

Only subagents whose resolved status is `BUSY` or `WAITING` are included in `session.subagents`.

- Completed (`IDLE`) subagents are not kept in the stack.
- Rationale: A stacked card must remain a crisp, unambiguous signal that background work is happening right now. Long-lived sessions accumulate dozens of historical subagent runs; showing finished subagents would leave almost every idle card permanently stacked.

### 3.4 Multi-Level Ancestry, Stale Parents, and Orphans

- **Multi-level subagents (A -> B -> C)**: Build an index of all schema-valid entries before visibility filtering. Walk `parentID` upward (bounded by `maxParentDepth` and a visited-ID set for cycle safety) to find each child's root ancestor. Even if intermediate subagent B is idle while grandchild C is still busy, C still rolls up cleanly under root A.
- **Archived subtrees**: If a child's ancestor has `time.archived !== undefined`, drop the child along with the archived parent.
- **Stale/quiet parent with active subagents**: A non-archived root session stays visible if it is active, waiting, recently updated in a TUI directory, **or has at least one active/waiting descendant**.
- **Orphan active subagent**: If an active/waiting child's `parentID` is missing from the `/api/session` response:
  - **Query mitigation**: Request `/api/session?limit=100` (both local and SSH). In the local `SessionsOpenCodeQueryService`, look up `GET /api/session/:id` for every active session missing from the list and for the first missing ancestor of each active session's parent chain, including the case where the listed parent is idle and only the root is missing.
  - **Parser fallback**: If a parent is still missing after query mitigation (e.g. over SSH), promote the active orphan to a standalone visible `SessionInfo` with `kind: SessionKindMapper.SUBAGENT` so active background work is never silently lost.

### 3.5 Separate Subagent Disclosure vs Transcript Disclosure

`SessionsSessionCard` already has a header chevron button to expand `.session-transcript` (token counts, last prompt, session ID). `DashboardSessionBox` has no transcript drawer at all.

**Decision**: Keep subagent expansion as a **dedicated interactive subagent bar/drawer** (`SessionsSubagentsSection`) independent from the transcript chevron:
- Works identically on both `SessionsSessionCard` and `DashboardSessionBox`.
- Works even when the parent session has `transcript === undefined`.
- Lets users inspect active subagents immediately without scrolling past 7 token stat rows.

---

## 4. Data Model Changes

### Shared Model (`src/shared/business/model/session-model.ts`)

```mermaid
classDiagram
    class SessionSnapshot {
        +string? errorMessage
        +number fetchedAt
        +SessionInfo[] sessions
        +UnreachableHost[] unreachableHosts
    }

    class SessionInfo {
        +string cwd
        +string? hostId
        +string? hostLabel
        +string kind
        +string name
        +SessionStatusMapper? ownStatus
        +number? pid
        +SessionProviderMapper provider
        +string sessionId
        +number startedAt
        +SessionStatusMapper status
        +SessionSubagentInfo[]? subagents
        +SessionTranscriptStats? transcript
    }

    class SessionSubagentInfo {
        +string agent
        +string model
        +string name
        +string sessionId
        +number startedAt
        +SessionStatusMapper status
        +number? updatedAt
    }

    SessionSnapshot *-- SessionInfo : sessions
    SessionInfo *-- SessionSubagentInfo : subagents (0..n, active only)
```

### Type Definitions

Add `SessionSubagentInfo` and optional fields on `SessionInfo` in `src/shared/business/model/session-model.ts`:

```ts
export type SessionSubagentInfo = {
  agent: string
  model: string
  name: string
  sessionId: string
  startedAt: number
  status: SessionStatusMapper
  updatedAt?: number
}

export type SessionInfo = {
  cwd: string
  hostId?: string
  hostLabel?: string
  kind: string
  name: string
  ownStatus?: SessionStatusMapper
  pid?: number
  provider: SessionProviderMapper
  sessionId: string
  startedAt: number
  status: SessionStatusMapper
  subagents?: SessionSubagentInfo[]
  transcript?: SessionTranscriptStats
}
```

Add `SUBAGENT = 'subagent'` to `src/shared/business/enum/session-kind-mapper-enum.ts` (for orphan fallback labeling and display in `resolveKindLabel`).

---

## 5. Backend & Data Flow Design

### Parsing & Tree Resolution Pipeline

```mermaid
flowchart TD
    Raw["OpenCode payload<br/>sessions + active + forms + permissions + tuiDirectories"] --> Schema["Parse all entries with Zod<br/>(capture id, parentID, agent, title, model, tokens, time, location)"]
    Schema --> Index["Index valid entries by id<br/>(separate archived IDs vs non-archived entries)"]
    Index --> Classify["Resolve ownStatus per entry:<br/>waiting -> WAITING<br/>active -> BUSY<br/>else -> IDLE"]
    Classify --> Split{"entry.parentID<br/>defined?"}

    Split -->|No: root entry| RootPool["Root candidates<br/>(non-archived)"]
    Split -->|Yes: child entry| ActiveCheck{"status is<br/>BUSY or WAITING?"}

    ActiveCheck -->|No: idle child| DropIdle["Drop idle child"]
    ActiveCheck -->|Yes: active child| Walk["Walk parentID to root ancestor<br/>(visited set + maxParentDepth)"]

    Walk --> WalkOutcome{"Ancestor<br/>outcome?"}
    WalkOutcome -->|Root found and non-archived| Attach["Attach SessionSubagentInfo<br/>to root's subagents list"]
    WalkOutcome -->|Ancestor archived| DropArchived["Drop child"]
    WalkOutcome -->|Parent missing from payload| Orphan["Promote to standalone SessionInfo<br/>with kind = 'subagent'"]

    RootPool --> VisCheck{"Root visible?<br/>active OR waiting OR<br/>has subagents OR<br/>recent in TUI dir"}
    Attach --> VisCheck
    VisCheck -->|No| DropRoot["Drop root"]
    VisCheck -->|Yes| RollUp["Sort subagents (WAITING, BUSY, startedAt asc)<br/>Compute effective status & ownStatus<br/>Build SessionInfo"]

    RollUp --> Output["Merged SessionInfo[]"]
    Orphan --> Output
```

### Detailed Service Changes

1. **`src/main/util/constant.ts`**
   - Under `constant.sessions.opencodeQuery`:
     - Add `maxParentDepth: 10` (the bound for both the parser's ancestor walk and the query service's ancestor climb) and `missingSessionLookupLimit: 20`.
     - Add `sessionsLimit: 100`, taken from a module-level constant so the SSH command requests the same limit.
   - Under `constant.sessions.ssh.remoteOpenCodeSessionsCommand`:
     - Change `opencode api GET /api/session` to `opencode api GET "/api/session?limit=100"`.
     - Existing active/form/permission/tuiDirectories sections remain unchanged because the remote script already loops over all active session IDs including subagents.

2. **`src/main/business/service/sessions/opencode-query-service.ts`**
   - Request `${service.url}${constant.sessions.opencodeQuery.sessionsPath}?limit=${String(constant.sessions.opencodeQuery.sessionsLimit)}`.
   - After fetching `sessions` and `active`, resolve the missing ids: every active session id that is absent from `sessions.data`, plus the first absent ancestor of each active list entry, found by climbing `parentID` through the entries present in the list (bounded by `maxParentDepth`, cycle safe). It is a single request round: the parents of recovered entries are never fetched.
   - Absent active sessions come first, the list is deduplicated and capped at `missingSessionLookupLimit` (20). Each id is fetched at `${service.url}${constant.sessions.opencodeQuery.sessionPathPrefix}/${id}` in the same round as the form and permission queries (a failed or unusable lookup contributes nothing), and recovered entries are appended to `sessions.data`, so long-running roots that fell past limit 100 still pair with their children.

3. **`src/main/business/service/sessions/opencode-parser-service.ts`**
   - Extend `openCodeSessionEntrySchema` with `agent: z.string().catch('')`.
   - Split parsing into clean single-responsibility protected helpers (using functional array methods and bounded recursion, respecting `eslint-plugin-no-loops`):
     - `_parseAllEntries`: validates every raw entry via `openCodeSessionEntrySchema.safeParse`, keeping valid entries in a `Map<string, OpenCodeSessionEntry>`.
     - `_resolveRootAncestor`: recursively walks `parentID` with a `visited` set and `depth` limit, returning `{ kind: 'archived' }`, `{ kind: 'root'; rootId }` or `{ kind: 'unresolved' }` (missing parent, cycle or depth exceeded).
     - `_resolveSubagentGroups` with `_appendActiveChildGroup` and `_appendRootSubagent`: filters child entries with status `BUSY` or `WAITING`, maps each to `SessionSubagentInfo` (or collects it as an orphan entry when the ancestor is `unresolved`) and groups the subagents by `rootId`. `_sortSubagents` orders each root's subagents by:
       1. Status rank (`WAITING`: 0, `BUSY`: 1, `IDLE`: 2, `UNKNOWN`: 3)
       2. `startedAt` ascending (stable row order across polls)
       3. `sessionId.localeCompare` tie-breaker
     - `_resolveEffectiveStatus`: returns `WAITING` if parent or any subagent is `WAITING`, else `BUSY` if parent or any subagent is `BUSY`, else parent's `ownStatus`.
     - `_isVisibleRootEntry`: returns `false` if archived; returns `true` if active, waiting, has active subagents, or `_isRecentlyUsedInTuiDirectory`.
     - `_buildSessionInfo`: sets `status` to effective status; only attaches `ownStatus` and `subagents` when `subagents.length > 0`.

4. **`src/main/business/service/sessions/ssh-service-singleton.ts`**
   - `mergeSessionSnapshots` spreads `{ ...session, hostId, hostLabel }`, which automatically preserves `subagents` and `ownStatus` with no extra mapping.

5. **`src/main/business/schema/mobile-api-schema.ts`**
   - `WsBroadcaster._serializeMessage` (`src/main/controller/mobile-server/ws-broadcaster.ts`) re-parses every outgoing mobile WebSocket message with `mobileWsMessageSchema` before serializing it, and zod strips unknown keys on parse. The new fields must therefore be declared in this schema, or `subagents` and `ownStatus` never reach mobile clients (only the rolled-up `status` would).
   - Add `sessionSubagentInfoSchema` (`agent`, `model`, `name`, `sessionId`, `startedAt`, `status`, optional `updatedAt`) and declare optional `ownStatus` and `subagents` on `sessionInfoSchema`. The IPC path to the desktop renderer needs no change: it forwards the `SessionSnapshot` as-is.

---

## 6. UI/UX Design & Renderer Changes

### Component & Interaction Structure

```mermaid
flowchart LR
    Page["SessionsPage / DashboardPage<br/>expandedSubagentSessionKeys: Set&lt;string&gt;"] --> StackWrap["Stack Wrapper: SessionsSessionStack<br/>.session-stack, always rendered<br/>is-empty uses display: contents"]
    StackWrap --> BackPlates["Stacked Back-Plates (1 or 2 layers)<br/>visible when collapsed &amp; subagents &gt; 0<br/>mouse-only targets (aria-hidden)<br/>the toggle bar is the accessible control"]
    StackWrap --> Card["SessionsSessionCard / DashboardSessionBox"]
    Card --> Header["Header: Origin, Title, Effective Status Badge,<br/>Focus Button, Transcript Chevron (Sessions only)"]
    Card --> Body["Project Path + Transcript Chips<br/>+ Optional Transcript Details"]
    Card --> SubSection["SessionsSubagentsSection"]
    SubSection --> ToggleBar["Toggle Strip:<br/>Layers Icon + Status Dot +<br/>'N active subagents' (+ 'M waiting') + Chevron"]
    SubSection --> Drawer["Expanded Subagents List:<br/>Optional 'Main session idle' note<br/>Per-subagent rows: Status Dot +<br/>Title (1 sentence, 2-line clamp) +<br/>Agent Role + Model + Uptime"]
```

### Visual Design Details

1. **Stacked Card Appearance (shared `SessionsSessionStack` component and `.session-stack` class)**
   - The wrapper `div.session-stack` is rendered around the card on both pages at all times, so the card is never unmounted and remounted when the first subagent appears or the last one finishes:
     - With no subagents it carries only `is-empty` and uses `display: contents`, so a plain card stays the grid item and is laid out exactly as before this feature.
     - With subagents it becomes the relative container (`isolation: isolate; position: relative; display: flex; flex-direction: column;`) that holds the back-plates and the card.
   - With subagents:
     - Render **1 back-plate** when `subagents.length === 1` (representing main + 1 subagent) and **2 back-plates** when `subagents.length >= 2` (classic stacked deck effect capped at 2 layers so grid layout stays predictable).
     - Back-plates use a **bottom-centered tapered offset** rather than horizontal overflow, so they never crowd grid column gutters or clip at viewport edges: every plate peeks 6px below the plate in front of it and is 6px narrower on each side (depth 1: plate 1 at `bottom: 0`, `left`/`right: 6px`; depth 2: plate 1 at `bottom: 6px`, `left`/`right: 6px`, plate 2 at `bottom: 0`, `left`/`right: 12px`).
     - Reserve bottom space on the wrapper (`padding-bottom: 6px` for 1 layer, `padding-bottom: 12px` for 2+ layers) when collapsed so the peeking layers never overlap the next grid row.
     - Back-plate styling matches `--surface`, `1px solid var(--hairline)`, `border-radius: 12px`, and a `3px` left border tinted to the subagents' highest urgency (`--session-waiting` purple if any subagent is waiting, `--meter-good` green if busy).
     - **Collapse on expand**: When the user expands the subagent list, transition the back-plates to `opacity: 0; transform: translateY(-6px)` and remove the extra bottom padding so the physical stack feels like it has fanned open into the card.
     - Clicking the peeking back-plate strip toggles expansion just like clicking the toggle bar. The plates are mouse-only targets (`aria-hidden`, not tabbable); the toggle bar inside the card is the single accessible control.
     - Respect `@media (prefers-reduced-motion: reduce)` by disabling stack transitions.

2. **Subagent Toggle Strip & Expanded List (`SessionsSubagentsSection`)**
   - Shared component placed at `src/renderer/src/ui-component/sessions/session-subagents-section.tsx` with a dedicated `LayersIcon` at `src/renderer/src/ui-component/icon/layers-icon.tsx`.
   - **Collapsed bar**:
     - Interactive `<button type="button" aria-expanded={isExpanded}>` spanning the card width.
     - Left group: `LayersIcon` + status dot (`is-waiting` or pulsing `is-busy`) + count text. The bar sets `text-align: left`, because buttons default to centered text:
       - `"1 active subagent"` / `"3 active subagents"`
       - When waiting subagents exist: `"3 active subagents · 1 waiting"` (with subtle `--session-waiting` tint on the bar border/background).
     - Right side: `ChevronIcon` rotating 180 degrees when expanded.
   - **Expanded drawer** (revealed directly under the toggle bar):
     - If `ownStatus === SessionStatusMapper.IDLE`, display a compact muted note: `"Main session idle, waiting on subagents"`.
     - Render an unordered list (`.session-subagents-list`) of active `SessionSubagentInfo` items. Each row shows:
       - **Status indicator**: `.session-status-dot` (`is-busy` pulsing green or `is-waiting` purple) plus a compact `Waiting` pill when `subagent.status === SessionStatusMapper.WAITING`.
       - **Title (what the subagent is working on)**: `sessionPresentationService.resolveSubagentTitle({ subagent })` (`subagent.name` -> fallback `subagent.agent` -> fallback `'Background subagent'`), styled with 2-line clamp (`-webkit-line-clamp: 2`) and full text in the `title` attribute tooltip so full one-sentence descriptions are readable without truncating mid-thought.
       - **Metadata row**: subtle muted chips/labels for:
         - `subagent.agent` (e.g. `ts-implementer`, `code-explorer`) when non-empty and distinct from the fallback title
         - Model label (`sessionPresentationService.resolveModelLabel({ model: subagent.model })`) when non-empty
         - Elapsed uptime (`up 2m`, computed from `nowMs - subagent.startedAt`)

3. **Sessions Page (`src/renderer/src/ui-component/sessions/page.tsx`)**
   - Add `expandedSubagentSessionKeys: Set<string>` state (independent of `expandedSessionKeys` used for transcript stats), pruning keys whose session is no longer present or no longer has subagents when snapshots update, so a fresh stack always starts collapsed.
   - Update `resolveSummaryLabel(sessions)` to count total active subagents across all sessions and append `· N subagent` / `· N subagents` when `totalSubagents > 0`.
   - Pass `isSubagentsExpanded` and `onToggleSubagents` to `SessionsSessionCard`.
   - Set `align-items: start` on `.sessions-grid` so expanding a card's subagents or transcript does not stretch neighboring cards in the same row.

4. **Dashboard Page (`src/renderer/src/ui-component/dashboard/page.tsx` & `session-box.tsx`)**
   - Add `expandedSubagentSessionKeys: Set<string>` state in `DashboardPage` and pass `isSubagentsExpanded` / `onToggleSubagents` to `DashboardSessionBox`.
   - Wrap `DashboardSessionBox` in the same `SessionsSessionStack` and render `SessionsSubagentsSection` below the transcript chips.
   - Update `.dashboard-page .dashboard-grid` in `src/renderer/src/ui-component/dashboard/dashboard.css`: replace `grid-auto-rows: 1fr` with `align-items: start`, so expanding one stacked session box does not stretch every usage and session box on the Dashboard. Consequence for every snapshot, with or without subagents: boxes have their natural height instead of all sharing the height of the tallest box.
   - Switch `DashboardSessionBox`'s `nowMs` tick to `fastNowTickIntervalMs` only when needed, or keep `nowTickIntervalMs` (30s is fine for `up Xm` uptime labels; if `finishedAtMs` pulsing already uses `nowMs`, keep existing behavior).

5. **Presentation Service (`src/renderer/src/business/service/session-presentation-service.ts`)**
   - Add pure helper functions:
     - `resolveSubagentTitle({ subagent })`: returns trimmed `subagent.name`, falling back to `subagent.agent`, then `'Background subagent'`.
     - `resolveSubagentCountLabel({ subagents })`: returns `'1 active subagent'` or `'<N> active subagents'`, appending `' · <M> waiting'` when any subagent has `SessionStatusMapper.WAITING`.
     - `resolveSubagentsStatus({ subagents })`: returns `SessionStatusMapper.WAITING` if any subagent is waiting, else `SessionStatusMapper.BUSY`.
     - `resolveTotalSubagentCount({ sessions })`: sums `(session.subagents ?? []).length` across all sessions.
     - `resolveUptimeLabel({ nowMs, startedAt })`: returns `'up <duration>'`. Moved here from `session-card.tsx` so the subagent rows share it.
     - `resolveRetainedSubagentKeys({ expandedSubagentSessionKeys, snapshot })`: keeps only the keys whose session is still in the snapshot and still has subagents.
     - `resolveToggledSessionKey({ key, keys })`: returns a new `Set` with the key added or removed. Both pages use it for their expand toggles.

---

## 7. Downstream Consumers & Backwards Compatibility

| Consumer | File | Impact & Behavior |
|---|---|---|
| Audio alerts | `src/renderer/src/ui-component/app-shell/index.tsx` | Automatically uses rolled-up `session.status`. Waiting sound plays when a subagent asks for input; finished sound waits until parent AND all subagents are idle. |
| Finished pulse | `src/renderer/src/business/service/session-finished-pulse-service.ts` | Tracks `BUSY -> IDLE` on `session.sessionId`. Pulses once when the entire session tree finishes. |
| Sidebar status dot | `src/renderer/src/business/service/menu-status-service.ts` | Shows purple `WAITING` dot on Sessions and Dashboard menu items whenever any parent or subagent is waiting. |
| Mobile derived events | `src/main/business/service/mobile-derived-events-service-singleton.ts` | Emits `SESSION_WAITING` when a subagent waits and `SESSION_FINISHED` only after all subagents finish. |
| Mobile WS / HTTP API | `src/shared/business/model/mobile-api-model.ts`, `src/main/business/schema/mobile-api-schema.ts` | Additive optional `subagents` and `ownStatus` fields on `SessionInfo`; existing mobile clients remain compatible without updates. The zod `mobileWsMessageSchema` must declare both fields, because the WS broadcaster strips undeclared keys. |
| Claude transcript enricher | `src/main/business/service/session-transcript-service.ts` | Skips OpenCode sessions; zero impact. |
| Focus terminal | `src/main/business/service/sessions/service-singleton.ts` | Focuses the parent session's terminal/tmux window where OpenCode TUI and its subagents run; zero impact. |

---

## 8. Step-by-Step Implementation Plan

All TypeScript implementation must follow the `writing-clean-ts` skill (`AGENTS.md`), respect project lint rules (`eslint-plugin-no-loops`, `eslint-plugin-sort-keys-fix`, `#src/` path aliases), and keep `contract-testing-ts` conventions.

### Step 1: Shared Models & Enums
- Update `src/shared/business/enum/session-kind-mapper-enum.ts`: add `SUBAGENT = 'subagent'`.
- Update `src/shared/business/model/session-model.ts`: add `SessionSubagentInfo` and optional `ownStatus` and `subagents` on `SessionInfo`.

### Step 2: Main Process Query & Parser
- Update `src/main/util/constant.ts`:
  - Add `maxParentDepth: 10`, `missingSessionLookupLimit: 20` and `sessionsLimit: 100` to `constant.sessions.opencodeQuery` (`sessionsLimit` comes from a module-level constant that the SSH command interpolates as well).
  - Update `constant.sessions.ssh.remoteOpenCodeSessionsCommand` to fetch `"/api/session?limit=100"`.
- Update `src/main/business/service/sessions/opencode-query-service.ts`:
  - Pass `?limit=${sessionsLimit}` to the `/api/session` request.
  - Look up missing sessions with `GET /api/session/:id` in the same request round: every active session absent from the list, plus the first absent ancestor found by climbing `parentID` from each active list entry through the entries that are present (bounded by `maxParentDepth`, cycle safe). Absent active sessions come first; the list is deduplicated and capped at `missingSessionLookupLimit`.
- Update `src/main/business/service/sessions/opencode-parser-service.ts`:
  - Parse `agent` in `openCodeSessionEntrySchema`.
  - Implement index + root-ancestor resolution (with visited set & depth cap), active subagent grouping/sorting, root visibility with active descendants, effective status roll-up + `ownStatus`, and orphan active subagent promotion.
- Update `src/main/business/schema/mobile-api-schema.ts`:
  - Add `sessionSubagentInfoSchema` and declare optional `ownStatus` and `subagents` on `sessionInfoSchema`, so the mobile WS broadcaster keeps the new fields.

### Step 3: Renderer Presentation Helpers
- Update `src/renderer/src/business/service/session-presentation-service.ts`:
  - Add `resolveSubagentTitle`, `resolveSubagentCountLabel`, `resolveSubagentsStatus`, and `resolveTotalSubagentCount`.

### Step 4: Shared Subagent UI Components
- Create `src/renderer/src/ui-component/icon/layers-icon.tsx` (compact stacked-layers SVG icon).
- Create `src/renderer/src/ui-component/sessions/session-stack.tsx` (shared stack wrapper: always rendered, 1 or 2 mouse-only back-plates, depth and state classes).
- Create `src/renderer/src/ui-component/sessions/session-subagents-section.tsx` (toggle bar + expanded subagents list with status dots, waiting badge, one-sentence title with 2-line clamp + tooltip, agent role chip, model label, uptime, and optional idle-parent hint).

### Step 5: Sessions Page & Session Card
- Update `src/renderer/src/ui-component/sessions/session-card.tsx`:
  - Add `isSubagentsExpanded` and `onToggleSubagents` props.
  - Render `.session-card-stack` wrapper + 1 or 2 clickable back-plates when `subagents.length > 0`.
  - Render `SessionsSubagentsSection` above the card footer.
  - Handle `SessionKindMapper.SUBAGENT` in `resolveKindLabel` (`'Subagent'`).
- Update `src/renderer/src/ui-component/sessions/page.tsx`:
  - Manage `expandedSubagentSessionKeys` state (with stale-key pruning on snapshot update).
  - Include active subagent count in `resolveSummaryLabel`.
- Update `src/renderer/src/ui-component/sessions/sessions.css`:
  - Add `.session-card-stack`, back-plate layers (`.session-card-stack-layer`), expanded collapse transitions, `.session-subagents-*` styles, reduced-motion overrides, and `align-items: start` on `.sessions-grid`.

### Step 6: Dashboard Page & Dashboard Session Box
- Update `src/renderer/src/ui-component/dashboard/session-box.tsx`:
  - Add `isSubagentsExpanded` and `onToggleSubagents` props.
  - Wrap the `<article>` in `SessionsSessionStack` and render `SessionsSubagentsSection` after the transcript chips.
- Update `src/renderer/src/ui-component/dashboard/page.tsx`:
  - Manage `expandedSubagentSessionKeys` state and pass props to `DashboardSessionBox`.
- Update `src/renderer/src/ui-component/dashboard/dashboard.css`:
  - Adjust `.dashboard-page .dashboard-grid` so expanded session boxes do not stretch unrelated grid rows, and style `.dashboard-session-box-stack`.

### Step 7: Tests & Verification
- Update and extend:
  - `src/main/business/service/sessions/opencode-parser-service.contract.yaml`
  - `src/main/business/service/sessions/opencode-parser-service.test.ts`
  - `src/main/business/service/sessions/opencode-query-service.contract.yaml` (and its harness `_opencode-query-service-contract-harness.ts` for `?limit=100` and missing-parent lookup)
  - `src/main/business/service/sessions/ssh-service-singleton.test.ts` (verify remote OpenCode sessions with active subagents merge cleanly with `hostId`/`hostLabel` intact)
  - `src/main/business/schema/mobile-api-schema.contract.yaml` (a session with `ownStatus` and `subagents` survives the mobile wire schema)
  - Add contract/unit tests for new `sessionPresentationService` subagent helpers.

---

## 9. Test Matrix & Verification Checklist

### Automated Test Cases to Cover

1. **Active subagent attached to busy parent**: `subagents` contains the child (`name`, `agent`, `model`, `startedAt`, `status: BUSY`), `status: BUSY`, `ownStatus: BUSY`.
2. **Active subagent attached to idle parent**: `status: BUSY` (rolled up), `ownStatus: IDLE`, `subagents` contains the active child.
3. **Waiting subagent on idle or busy parent**: `status: WAITING`, `ownStatus: IDLE` or `BUSY`, waiting subagent sorted first in `subagents`.
4. **Idle/completed subagents excluded**: when all subagents are idle, `subagents` and `ownStatus` are omitted from the parent `SessionInfo`.
5. **Stale parent kept visible by active subagent**: parent outside `recentSessionWindowMs` (or outside `tuiDirectories`) remains visible while it has an active/waiting subagent.
6. **Multi-level subagent roll-up**: grandchild (`C.parentID = B`, `B.parentID = A`) rolls up under root `A`, even when intermediate `B` is idle.
7. **Cycle safety**: corrupt `parentID` cycle (`A -> B -> A`) terminates cleanly without infinite recursion.
8. **Archived parent drops subtree**: active or idle child pointing to an archived parent is excluded.
9. **Orphan active subagent**: active child whose `parentID` is missing from the sessions list is promoted to a standalone `SessionInfo` with `kind: 'subagent'`.
10. **Deterministic subagent ordering**: `WAITING` before `BUSY`, then `startedAt` ascending, then `sessionId`.
11. **SSH end-to-end envelope**: remote OpenCode parent + active subagent parses and merges with `hostId`/`hostLabel` preserved.
12. **Local missing-parent lookup**: when `/api/session?limit=100` omits the parent of an active subagent, `SessionsOpenCodeQueryService` fetches `/api/session/:parentId` and includes it.
13. **Mobile wire schema**: a session carrying `ownStatus` and `subagents` parses through `mobileWsMessageSchema` with both fields intact, and a subagent `status` outside the enum is rejected.
14. **Depth cap**: a straight parent chain `maxParentDepth` hops long resolves to its root; one level deeper the child becomes an orphan.
15. **Cycle variants**: a cycle that does not include the starting child (C -> B -> A -> B) and a self-loop both terminate and make the active child an orphan.
16. **Nested ancestor climb** (local query): when the active child's parent is listed but idle and the root is absent, the service fetches the root; a cycle among listed entries fetches nothing.
17. **Cap ordering**: absent active sessions are looked up before missing ancestors (deliberate).
18. **Component render contract**: `SessionsSessionStack` (wrapper always present, plate count, state classes, plates hidden from the accessibility tree) and `SessionsSubagentsSection` (toggle state, list, idle note, waiting pill, title fallbacks).

### Verification Commands

```bash
pnpm typecheck
pnpm lint
pnpm test:contract
```

### Manual Verification (`pnpm dev`)

1. Start an OpenCode session and spawn 1 background subagent: verify 1 stacked back-plate appears, badge says `1 active subagent`, card stays `Working` even when main turn finishes.
2. Spawn 2+ parallel background subagents: verify 2 stacked back-plates appear, badge says `N active subagents`, expanding collapses the back-plates and displays each subagent's status, one-sentence title, agent role, model, and uptime.
3. Trigger a permission prompt or question inside a subagent: verify the card switches to purple `Waiting for input` pulse, waiting sound plays, sidebar dot turns purple, and expanded list highlights the waiting subagent at the top.
4. Let all subagents complete: verify back-plates disappear, card transitions `Working -> Idle`, and finished sound + pulse fire once.
5. Verify both **Sessions** page and **Dashboard** page in light/dark themes and with `prefers-reduced-motion: reduce`.

---

## 10. Implementation Verification Record

Recorded on 2026-12-13, while implementing.

- **Live daemon through the real pipeline.** The real `SessionsOpenCodeQueryService` and `SessionsOpenCodeParserService` were run against the running OpenCode daemon every 5 seconds for 3 minutes while two subagents were running (36 samples), and once more on the final code.
  - A running subagent does appear in `/api/session/active`.
  - In 34 of the 36 samples the parent session was itself idle (absent from the active set) while both subagents were busy, and it came out as `status: 'busy'`, `ownStatus: 'idle'`, with both subagents attached. Before this change that session showed as idle with a finished signal.
- **Rendering.** The real `SessionsSessionCard` and `DashboardSessionBox` were rendered to static markup with the real stylesheets and captured in a hidden Electron window, in collapsed and expanded states. This confirmed the plate geometry, the expanded list, and that cards without subagents keep their previous layout (identical page height before and after). It also caught one defect, since fixed: the count label was centered in the toggle bar.
- **Automated checks on the final tree.** `pnpm typecheck` exit 0, `pnpm lint` exit 0, `pnpm test:contract` with 56 files and 943 tests passing (53 files and 833 tests before the feature), and a production `electron-vite build` succeeding.
- **Review.** An independent review of the source found no critical or major defects. Its minor findings were fixed: the parent lookup climbs through listed entries, the stack wrapper is always rendered so the card never remounts, the plates are hidden from the accessibility tree, and the toggle bar's busy dot pulses.

### Not verified

- The running app itself: hover, transitions and focus behavior were not exercised, only static renders of the real components.
- A real SSH host: the remote command and the envelope parsing are covered by tests only.
- Older mobile companion clients: the new fields are additive, but no existing client was run against them.

### Decisions made during implementation

- Cards and boxes take their natural height on both pages (`align-items: start`). Before, every Dashboard box was as tall as the tallest box, and cards in a Sessions row shared one height. This applies to every snapshot, with or without subagents.
- The OpenCode list is requested with `limit=100` instead of the default 50, so idle sessions inside the recent window that used to fall off the first page can now appear.
- Absent active sessions are looked up before missing ancestors when the lookup cap is reached.
- The plates behind a stacked card are mouse-only; the toggle bar is the single accessible control.

### Left as optional follow-ups

- A shared hook for the expand-state wiring that the Sessions page and the Dashboard still duplicate.
- Unifying the query service's waiting and missing-session fetch helpers.
