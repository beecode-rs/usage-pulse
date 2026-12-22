# Usage Pulse: battery, CPU and memory efficiency analysis

Scope: desktop Electron app at `src/` (main process, preload, React renderer). Read-only review of the code as of 2026-12-21. Every finding cites `file:line`. Where a cost is estimated rather than measured, it is labelled as an estimate.

One local measurement was taken: `claude agents --json` (the command the sessions poller spawns) was timed with `/usr/bin/time -l` three times on the analysis machine: about 0.06 s wall, 0.04 s user + 0.02 s sys CPU, about 105 MB peak RSS and about 495 M instructions per run.

## 1. Summary

The app has no tray icon, no canvas, no `requestAnimationFrame` loops and no file watchers. Its energy cost is driven by three things:

1. **Main process sessions poll every 5 s** (`src/shared/util/constant.ts:139-143`), and each tick spawns the `claude` CLI, re-reads changed Claude transcripts in full (twice), probes subagent folders, calls the local OpenCode HTTP API, and every 15 s opens a fresh `ssh` connection per configured host. When the mobile server is enabled this runs forever, even with the window hidden and no phone connected (`src/main/business/service/sessions/poll-service-singleton.ts:102-104`).
2. **Always-on infinite CSS animations** that animate paint-only properties (`box-shadow`, registered custom property feeding `color-mix()` border colour). The side menu brand dot pulses permanently whenever the window is on screen (`src/renderer/src/ui-component/side-menu/side-menu.css:36-46`, `:71`), which keeps the renderer producing frames at the display refresh rate even when nothing changes.
3. **1 Hz React re-render ticks** at page level and per card (`src/renderer/src/ui-component/sessions/page.tsx:304-312`, `src/renderer/src/ui-component/dashboard/session-box.tsx:68-76`, `src/renderer/src/ui-component/usage-dashboard/index.tsx:114-122`), plus a full sessions snapshot pushed over IPC every 5 s even when unchanged.

There is no `powerMonitor` usage anywhere in `src/` (searched for `powerMonitor`, `onBattery`, `suspend`, `resume`): the app does not react to sleep, wake, lock screen or battery state.

## 2. Animations

### 2.1 Inventory

| # | Animation | Where | Property animated | When it runs | Cost class |
|---|---|---|---|---|---|
| A1 | Side menu brand dot pulse, 2.6 s infinite | `src/renderer/src/ui-component/side-menu/side-menu.css:39` (keyframes `:71`), rendered unconditionally at `src/renderer/src/ui-component/side-menu/index.tsx:172` | `box-shadow` spread | **Always**, whenever the window is visible | Main-thread style + paint every frame |
| A2 | Mobile device dot pulse, 2.6 s infinite | `src/renderer/src/ui-component/mobile/mobile.css:42` (keyframes `:181`), one per connected device (`src/renderer/src/ui-component/mobile/device-card.tsx:15`) | `box-shadow` | While Mobile page open with devices | Main-thread paint every frame |
| A3 | Session waiting pulse, 1.2 s infinite | `src/renderer/src/ui-component/sessions/sessions.css:249-260` | registered property `--session-pulse-wave` (`:107-111`) used inside `color-mix()` border colour (`:251`) | Each session in WAITING state, on Sessions and Dashboard pages (`session-card.tsx:212`, `dashboard/session-box.tsx:95`) | Main-thread style recalc + paint every frame (custom property animations are not compositor-accelerated) |
| A4 | Session finished pulse: outer decay (default 30 s via inline `animationDuration`, `session-finished-pulse.tsx:8`) + inner wave 1.2 s infinite | `sessions.css:224-247` | two registered properties multiplied inside `color-mix()` | For `sessionFinishedPulseMs` (default 30 000, max 60 000, `src/shared/util/constant.ts:128-132`) after a session goes BUSY to IDLE; unmounted by the 1 s tick (`session-finished-pulse.tsx:18`) | Same as A3, bounded in time |
| A5 | Busy status dot pulse, 1.6 s infinite | `sessions.css:651-670` | `opacity` | Each BUSY session and BUSY subagent toggle | Compositor-friendly, but still continuous frames |
| A6 | Refresh spinners, 1 s infinite | `sessions.css:698-712`, `usage-dashboard/usage-dashboard.css:484-496` | `transform: rotate` | Only while a refresh is in flight | Compositor, short-lived, negligible |
| A7 | Trigger pulse / ok flash | `usage-dashboard.css:519-555` | `opacity`, `color` (2 s, finite) | Only during a manual trigger | Negligible |

`prefers-reduced-motion` is honoured only for A3, A4, A5 and the session refresh spinner (`sessions.css:262-290`). A1, A2 and A6 (usage dashboard) have no reduced-motion fallback.

### 2.2 Cost estimate

- Chromium can run `opacity` and `transform` animations on the compositor thread, but `box-shadow` and animated custom properties feeding `color-mix()` need a main-thread style recalc and a repaint of the affected area on every animation frame. The painted areas here are tiny (9 px dot, card borders), so per-frame cost is small; the real cost is that **any running infinite animation forces the renderer and GPU process to produce frames at the display refresh rate (60 Hz, or up to 120 Hz on ProMotion panels)** instead of idling. That prevents CPU and GPU package idle states and is visible in Activity Monitor as constant low-level Energy Impact for the "Usage Pulse Helper (Renderer)" and "(GPU)" processes.
- A1 is the most important one because it is unconditional: an idle Usage Pulse window sitting on screen never stops rendering frames.
- Chromium already stops CSS animations for hidden, minimised and (on macOS) fully occluded windows, so these animations cost nothing when the window is hidden. They do run when the window is visible but unfocused, for example on a second monitor.
- No tray icon frame cycling, `nativeImage` generation, canvas, or `requestAnimationFrame` exists in `src/` (searched), so there is no per-frame image generation cost.

### 2.3 Smooth pulse vs discrete blink

| Option | Frames produced | Main-thread work | Verdict |
|---|---|---|---|
| Current smooth `box-shadow` / custom property pulse | Every vsync (60 to 120/s) | Style + paint each frame | Most expensive |
| Same keyframes with `steps(2)` easing | Likely still scheduled every frame by Blink while the animation is active (Blink services running main-thread animations per frame regardless of easing; verify in the Performance panel Frames track) | Paint only when the step changes, but animation servicing continues | Uncertain saving, must be measured before relying on it |
| Rewrite as `opacity` animation on a pseudo-element with a fixed colour | Every vsync, but on the compositor | Near zero on main thread | Moderate saving, keeps smooth look; GPU still busy |
| JS class toggle from **one shared** timer every 800 to 1000 ms (no CSS animation running) | About 1 to 1.25 frames/s | One style recalc + small paint per toggle | Largest saving for continuous indicators |
| Finite pulse (e.g. `animation-iteration-count: 3`) then static highlight | Frames only for a few seconds after a state change | None afterwards | Largest saving, best for "attention" cues |

Recommendation:

- A1 (brand dot): make it static by default. Pulse only on status change (finite iterations) or only for `is-error` / `is-waiting` states. This removes the only unconditional animation.
- A3 (waiting pulse): this is a deliberate attention signal, so keep a visible cue but switch to either a discrete blink driven by one shared 1 s timer, or an `opacity` animation of a pre-coloured `::after` border (compositor only). Optionally settle to a static highlighted border after N minutes of waiting.
- A4 (finished pulse): keep the decay, but change the inner wave to `opacity` on a pre-coloured element; it is already time-bounded.
- A2 and A5: switch A2 to `opacity`; A5 is already `opacity`. Add `prefers-reduced-motion` fallbacks to A1, A2 and the usage dashboard spinner.
- Pausing on blur: Chromium already pauses on hide, minimise and occlusion, so an explicit "pause when hidden" adds little. Pausing on unfocus (`document.hasFocus()`) is possible via a class on `<body>` with `animation-play-state: paused`, but it would hide the WAITING cue exactly when the user is in another app, which is a functional trade-off. Prefer the finite or discrete variants above.

## 3. Other CPU and memory hot spots

### 3.1 Main process polling

| Poller | Interval | What a tick does | When active |
|---|---|---|---|
| Sessions poll | `sessionsRefreshIntervalMs`, default **5 000 ms**, min 2 000 (`src/shared/util/constant.ts:139-143`), scheduled at `src/main/business/service/sessions/poll-service-singleton.ts:211-221` | See 3.2 | Window visible **or** mobile server enabled (`poll-service-singleton.ts:102-104`) |
| Usage poll | Per tracker, 600 000 ms work hours / 1 200 000 ms off hours (`src/shared/util/constant.ts:44-52`), min 60 000 (`:154-157`); timer at `src/main/business/service/usage-poll-service-singleton.ts:510-528` | HTTPS call to provider, optional keychain read / CLI token refresh | Window visible or mobile server enabled (`usage-poll-service-singleton.ts:161-163`) |
| Mobile WS heartbeat | 30 000 ms (`src/shared/util/constant.ts:77`, `src/main/controller/mobile-server/ws-broadcaster.ts:39-41`) | ping clients | Mobile server enabled |
| Remote server WS watchdog / reconnect | 75 000 ms watchdog, exponential backoff 1 s to 30 s (`src/main/util/constant.ts:165-172`, `src/main/business/service/remote-server-ws-client-service.ts:153-183`) | reconnect | Remote servers configured |
| Update check | Once at start (`src/main/app-boot/life-cycle/update-check-life-cycle.ts:12-17`) | GitHub release fetch | Startup only |

The usage poll is already cheap (10 to 20 min intervals). The sessions poll dominates.

### 3.2 What one sessions poll tick costs

`_SessionsPollService._fetchSnapshot` (`poll-service-singleton.ts:167-187`) runs:

1. **`claude agents --json` child process** every tick: `src/main/business/service/sessions/claude-query-service.ts:13`, called from `service-singleton.ts:676` and `:715-717`. Measured on the analysis machine: about 60 ms CPU and 105 MB peak RSS per spawn. At 5 s that is about 12 spawns/min, roughly 1.2 percent of one core on average plus a 105 MB transient memory spike every 5 s (estimate derived from the measurement; real cost depends on the user's `claude` install).
2. **OpenCode local HTTP**: reads the service file and makes 2 requests, then 2 more per active session (forms, permissions) plus recovery requests (`src/main/business/service/sessions/opencode-query-service.ts:70-117`). Cheap per call, but it is N+2 requests every 5 s.
3. **Claude subagent probing** per Claude session: `readdir` of the subagents folder, `readFile` + `stat` of every `agent-*.meta.json`, head/tail reads of every agent JSONL (`src/main/business/service/sessions/claude-subagent-query-service.ts:39-90`, `:183-240`). None of this is cached by mtime. If the direct project folder is missing it falls back to `readdir` of all of `~/.claude/projects` and probes every folder (`:106`, `:115-136`).
4. **Full transcript re-read, twice**: `SessionTranscriptService` caches by mtime but reads and parses the **entire** JSONL whenever the mtime changed (`src/main/business/service/session-transcript-service.ts:82-93`). The subagent service independently reads and splits the **same** file again (`claude-subagent-query-service.ts:345-366`). For a BUSY session the mtime changes almost every tick, so both full reads happen every 5 s. Recent transcripts on the analysis machine were 1.3 to 2.1 MB each, so this is several MB of read + UTF-8 decode + JSON parse every 5 s per busy session, plus string garbage for the GC.
5. **SSH hosts**: per host, two `ssh` processes (Claude and OpenCode query, `src/main/business/service/sessions/ssh-service-singleton.ts:213-216`, `:293-300`) whenever the 15 s cache expires (`src/main/util/constant.ts:330`, `ssh-service-singleton.ts:190`). `_buildSshArgs` (`ssh-service-singleton.ts:333-345`) has no `ControlMaster`/`ControlPersist`, so each call is a full TCP + key exchange + auth handshake: about 8 ssh handshakes per minute per host.
6. **IPC + WS fan-out**: every snapshot is emitted on the bus (`poll-service-singleton.ts:154`) and forwarded to the renderer unconditionally (`src/main/controller/rxjs-bus/ipc-forwarder.ts:19-24`), so the renderer receives and re-renders a new object every 5 s even when nothing changed.

Good existing safeguards: in-flight de-duplication (`poll-service-singleton.ts:80-91`, `service-singleton.ts:60-66`), `setTimeout` chaining after completion (no overlapping ticks), polling stops on hide/minimise when the mobile server is off (`poll-service-singleton.ts:58-76`, `usage-poll-service-singleton.ts:81-98`), bounded caches (`cacheEntryLimit: 500`, `src/main/util/constant.ts:221`, `:342-344`), bounded run log (`src/main/dal/trigger-run-log-dal.ts:75`, `src/main/business/repo/trigger-run-log-repo.ts:53`), IPC listeners are removed on unsubscribe (`src/preload/index.ts:101-104` and siblings).

### 3.3 Polling scope issues

- **Mobile server keeps everything polling while hidden**: `_isPollingEnabled()` returns true whenever `isMobileServerEnabled`, regardless of whether any device is connected (`poll-service-singleton.ts:102-104`, `usage-poll-service-singleton.ts:161-163`). Closing the window quits the app (`src/main/app-boot/app-bootstrap.ts:14-16`), but hide or minimise with the mobile server on keeps the 5 s session poll (with `claude` spawn and transcript reads) running indefinitely.
- **"Visible" means not hidden and not minimised**: visibility is tracked only via `show`, `restore`, `hide`, `minimize` (`src/main/lib/app-window.ts:97-100`). A window that is covered by other windows or sits on another Space still counts as visible, so the main-process poll keeps running at 5 s while the user cannot see it. The renderer is throttled by Chromium in that case, but the main-process poll is not.
- **Any settings save triggers immediate refresh of everything**: both pollers subscribe to `SETTINGS_SAVED` and call `restart()` which calls `refreshNow()` (`poll-service-singleton.ts:22-29`, `:43-47`; `usage-poll-service-singleton.ts:41-48`, `:66-70`). Changing e.g. sound volume re-fetches all provider APIs and re-runs the sessions scan, even when the window is hidden (`refreshNow` does not check `_isPollingEnabled`).

### 3.4 Renderer

- **1 s ticks re-render whole pages**: `SessionsPage` (`src/renderer/src/ui-component/sessions/page.tsx:304-312`) and `UsageDashboard` (`src/renderer/src/ui-component/usage-dashboard/index.tsx:114-122`) set page-level `nowMs` every second, re-rendering every card. No `memo`/`useMemo` exists anywhere under `ui-component` (searched, 0 hits), so each tick re-renders all children.
- **Per-card 1 s intervals**: each dashboard `SessionBox` owns its own 1 s interval (`src/renderer/src/ui-component/dashboard/session-box.tsx:68-76`) but uses `nowMs` only for `isPulsing` (`:81`), which changes exactly once per finished session. N sessions means N timers and N re-renders per second.
- **Refresh progress bar**: own 1 s interval per tracker while auto refresh is active (`src/renderer/src/ui-component/dashboard/refresh-progress-bar.tsx:20-36`).
- App shell has a 30 s tick (`src/renderer/src/ui-component/app-shell/index.tsx:401-408`), and usage boxes 30 s (`dashboard/usage-box.tsx:77-84`, `usage-dashboard/usage-window-box.tsx:24-31`): fine.
- **Unchanged snapshots still trigger renders**: `storeSnapshot` sets state unconditionally (`sessions/page.tsx:151-159`); combined with 3.2 item 6 this is a full sessions page render every 5 s.
- Only the active page is mounted (`app-shell/index.tsx` page switch around lines 474-512), so inactive pages do not tick. Good.
- Renderer timers are throttled by Chromium when the window is hidden (default `backgroundThrottling`, not overridden: `src/main/lib/app-window.ts:24-28`). Good.

### 3.5 Windows, processes, memory

- Single `BrowserWindow`, `show: false` until `ready-to-show` (`src/main/lib/app-window.ts:17-34`), no hidden extra windows, no devtools auto-open (none found). `sandbox: false` (`app-window.ts:27`) has no direct energy effect.
- Child processes on demand only (focus helpers, scheduling, triggers) except `claude` and `ssh` in the poll loop (3.2).
- No unbounded arrays found in pollers: maps are keyed by tracker / host / file path and cleared or capped.

## 4. Sleep, wake and power source behaviour

No `powerMonitor` handlers exist, so behaviour is whatever the timers and sockets do by default:

- **Timers across sleep**: all polling uses chained `setTimeout` (`poll-service-singleton.ts:219`, `usage-poll-service-singleton.ts:523`). Node timers use a monotonic clock; on macOS that clock is expected not to advance during sleep (to verify with a sleep test), so a usage poll with 6 minutes left before sleep fires about 6 minutes **after** wake rather than immediately. Result: no burst on wake (chained timeouts cannot pile up), but **stale usage data is shown after wake** until the old timer elapses. The renderer does flag staleness using wall-clock `Date.now()` (`app-shell/index.tsx:401-418`, `resolveStaleStatusDot`), so the user sees a stale dot rather than silently wrong numbers.
- **Network not ready on wake**: if the first post-wake usage fetch fails, the tracker snapshot becomes `ERROR` (`usage-poll-service-singleton.ts:420-428`) and the next attempt is a full interval later (`:495-508`), i.e. 10 to 20 minutes of error state for a transient failure. No aggressive retry (good for power), but poor freshness.
- **Sessions after wake**: the 5 s timer fires shortly after wake; `ssh` calls may hit `ConnectTimeout` while Wi-Fi reconnects and mark hosts unreachable for one 15 s cache window. Self-healing, no storm.
- **Remote server WebSocket**: the dead socket is only detected by the 75 s watchdog (`remote-server-ws-client-service.ts:153-158`), which is itself a timer affected by sleep, so remote data can stay stale for over a minute after wake; reconnect then uses capped exponential backoff (`:170-183`). No storm.
- **Mobile server**: WS clients will be dropped by the heartbeat on the next 30 s tick (`ws-broadcaster.ts:39-41`). Fine.
- **Lock screen / on battery**: not observed. The 5 s sessions poll and all animations run identically on battery and AC.

## 5. Proposals

Effort: S = under half a day, M = 1 to 2 days, L = more than 2 days.

### High impact

**H1. Stop polling in the background when the mobile server has no connected clients** (S)
- Where: `poll-service-singleton.ts:102-104`, `usage-poll-service-singleton.ts:161-163`, connection count available via `getConnectedDevices()` (`mobile-server-service-singleton.ts:130`).
- Current: mobile server enabled means 5 s polling forever, even with zero devices.
- Proposed: `isPollingEnabled = isWindowVisible || connectedDeviceCount > 0`; on first device connect, call `refreshNow()` and resume; on last disconnect, stop.
- Savings: removes the entire 3.2 workload (about 12 `claude` spawns/min, transcript reads, ssh) whenever the window is hidden and no phone is attached.
- Functionality: preserved. A connecting phone gets a fresh snapshot immediately. Trade-off: first payload after connect waits for one poll (about 0.1 to 1 s).

**H2. Remove the unconditional brand dot animation** (S)
- Where: `side-menu/side-menu.css:36-46`, `:71-83`.
- Current: infinite `box-shadow` pulse, always on.
- Proposed: static dot; pulse with `animation-iteration-count: 3` only when the status class changes, or only for `is-error` / `is-waiting`. Add a `prefers-reduced-motion` rule.
- Savings: an idle visible window stops producing frames entirely (from 60 to 120 frames/s to about 0). This is the largest renderer/GPU saving.
- Functionality: status colour still conveyed; trade-off is the decorative "alive" pulse.

**H3. Incremental transcript reading and a single shared read** (M)
- Where: `session-transcript-service.ts:82-93`, `claude-subagent-query-service.ts:345-366`.
- Current: full file read and parse on every mtime change, done twice by two services.
- Proposed: one shared transcript reader keyed by path that stores `{ size, mtimeMs, byteOffset, parserState }` and on change reads only bytes `[byteOffset, size)` with `fs.open` + `read`, feeding new lines into the existing parsers (`src/main/lib/claude-transcript-parser/_state.ts` and `_record-applier.ts` already model incremental state). Fall back to full read if the file shrank.
- Savings: per busy session per tick from about 1 to 2 MB read + parse (x2) to a few KB. Large CPU and GC reduction during active Claude work.
- Functionality: preserved (same parsed result); must be covered by the existing parser contract tests.

**H4. Adaptive sessions interval** (S to M)
- Where: `poll-service-singleton.ts:200-212`, default in `src/shared/util/constant.ts:139-143`.
- Current: fixed 5 s.
- Proposed: keep the user setting as the "active" interval, but back off (e.g. x3, capped at 30 s) when no session is BUSY or WAITING for a few consecutive ticks, when the window is unfocused (`browserWindow.on('blur'|'focus')` in `app-window.ts`), or when `powerMonitor.isOnBatteryPower()` is true; snap back to the base interval on focus, on any status change, or on mobile request.
- Savings: when idle, cuts `claude` spawns and file I/O by about 3 to 6x.
- Functionality: preserved while sessions are active; trade-off is up to one longer interval of latency when a session starts while the app is unfocused and idle.

### Medium impact

**M1. Skip unchanged snapshots** (S)
- Where: `poll-service-singleton.ts:150-156`, `ipc-forwarder.ts:19-24`, `sessions/page.tsx:151-159`.
- Proposed: compare the new snapshot with the previous one ignoring `fetchedAt` (stable JSON compare is cheap for this size); if equal, do not emit the full payload (optionally emit only `fetchedAt`). In the renderer, keep the previous object reference when equal.
- Savings: removes a full IPC structured clone, WS broadcast and full page render every 5 s in steady state.
- Functionality: preserved; "last refreshed" display can use the lightweight `fetchedAt` update.

**M2. Replace per-card and page-level 1 s ticks with targeted timers** (S to M)
- Where: `dashboard/session-box.tsx:68-76`, `sessions/page.tsx:304-312`, `usage-dashboard/index.tsx:114-122`.
- Proposed: for the finished pulse, schedule one `setTimeout` at `finishedAtMs + pulseMs` (the only moment `isPulsing` flips) instead of 1 Hz ticks. Move any remaining 1 s countdown into the leaf component that displays it (progress bar) so only that small node re-renders, and wrap cards in `React.memo`.
- Savings: from (N cards + 1 page) re-renders per second to near zero when idle.
- Functionality: preserved; pulses end within milliseconds of the configured time instead of within 1 s.

**M3. Cheaper attention animations** (S)
- Where: `sessions.css:224-260` (A3, A4), `mobile/mobile.css:39-48`, `:181-193` (A2).
- Proposed: animate `opacity` of a pre-coloured `::after` border instead of a custom property in `color-mix()`, or a discrete blink from one shared 1 s timer toggling a class on the container. Measure `steps()` before choosing it (see 2.3).
- Savings: moves per-frame work off the main thread (opacity) or cuts frames to about 1/s (discrete).
- Functionality: cue preserved; discrete blink is visually less smooth.

**M4. Reuse SSH connections** (S)
- Where: `ssh-service-singleton.ts:333-345`.
- Proposed: add `-o ControlMaster=auto -o ControlPath=<app data dir>/ssh-%C -o ControlPersist=60`.
- Savings: avoids a full key exchange for about 8 calls/min/host; ssh client CPU and network wakeups drop substantially.
- Functionality: preserved; trade-off is a lingering master process for 60 s after the last call and a socket file in app data.

**M5. Sleep / wake handling via `powerMonitor`** (S)
- Where: new life cycle next to `src/main/app-boot/life-cycle/usage-poll-life-cycle.ts`.
- Proposed: on `suspend` / `lock-screen` call `stop()` on both pollers; on `resume` / `unlock-screen` wait about 5 s (or until `net.isOnline()`), then run `_resumeTrackers()` / `_resumeAutoRefresh()`, which already compute the remaining delay from wall clock `fetchedAt`. Also force a remote WS reconnect on resume instead of waiting for the 75 s watchdog. On `on-battery` / `on-ac` apply H4 multipliers.
- Savings: no work while locked; fresh data right after wake without bursts.
- Functionality: improved freshness; nothing removed.

**M6. Short retry after a failed usage poll** (S)
- Where: `usage-poll-service-singleton.ts:495-508`.
- Proposed: if the poll ended in `ERROR` due to a network error, schedule one retry after 30 to 60 s (with backoff) instead of the full interval.
- Savings: none in CPU (slightly more work), but avoids 10 to 20 min stale error state after wake. Listed for completeness of the sleep story.

### Low impact

**L1. Cache subagent metadata by mtime** (S): `claude-subagent-query-service.ts:183-240` re-reads every meta file and JSONL head/tail every tick. Cache per file by `mtimeMs`, and cache the resolved project folder per session id to avoid the `~/.claude/projects` scan fallback (`:115-136`).

**L2. Do not refresh on unrelated settings saves** (S): in `restart()` (`poll-service-singleton.ts:43-47`, `usage-poll-service-singleton.ts:66-70`) only re-poll when poll-relevant fields changed (trackers, tokens, intervals, ssh hosts), and respect `_isPollingEnabled()`.

**L3. Treat occluded windows as hidden for main-process polling** (M): combine `blur` with a renderer-side `document.visibilityState` report via IPC (Chromium marks occluded windows hidden on macOS) to feed `setWindowVisibility` (`app-window.ts:84-101`). Trade-off: needs care so focus changes do not cause poll churn.

**L4. Reduced-motion coverage** (S): add `prefers-reduced-motion` rules for `side-menu.css:39`, `mobile.css:42`, `usage-dashboard.css:485`, `:520`.

## 6. Phased plan

1. **Phase 1 (quick wins, about 1 day)**: H1, H2, M1, L4. Low risk, biggest idle-state savings.
2. **Phase 2 (about 2 days)**: M2, M3, M4, M5, L2. Renderer churn, SSH reuse, sleep/wake correctness.
3. **Phase 3 (about 2 to 3 days)**: H3, H4, L1, L3, M6. Needs contract tests for the incremental transcript reader and the adaptive interval logic.

## 7. Measuring before and after

Run each scenario for 10 minutes on battery, same display, same set of sessions:

- Scenario A: window visible and idle, no sessions active.
- Scenario B: window visible, 2 busy Claude sessions.
- Scenario C: window hidden, mobile server enabled, no phone connected.
- Scenario D: sleep 10 min, wake, observe the first 2 minutes.

Tools:

- **Activity Monitor, Energy tab**: Energy Impact and "12 hr Power" for Usage Pulse and its Helper (Renderer / GPU) processes.
- **`sudo powermetrics --samplers tasks,gpu_power -i 5000 -n 120`**: per-process CPU ms/s, wakeups per second, GPU active residency. Wakeups and GPU residency are the key metrics for H2 and M3.
- **`app.getAppMetrics()`** logged every 30 s from main (dev build only): CPU percent and working set per process type, confirms H1, H3, H4.
- **Chrome DevTools Performance panel** on the renderer: record 10 s idle; check the Frames track (should be empty after H2), "Recalculate Style" / "Paint" counts (A1, A3), and React commits (M1, M2; use React DevTools Profiler "highlight updates").
- **Process spawn rate**: `sudo execsnoop` style tracing or `ps` sampling to count `claude` and `ssh` spawns per minute (expected: about 12/min and 8/min/host today).
- **Disk reads**: `sudo fs_usage -w -f filesys <pid> | grep jsonl` to confirm H3 removes repeated full transcript reads.
- **Sleep test (D)**: log poll timestamps around `powerMonitor` events to confirm timer behaviour after wake and freshness after M5.
