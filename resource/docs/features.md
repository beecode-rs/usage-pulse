# Features

Detail behind the features listed in the README's Features section — settings, edge cases, and how things work under the hood.

## Usage limits (trackers)

<img src="../screenshots/usage.png" height="480" alt="Usage dashboard" />

Any number of provider trackers — Claude, z.ai, or several of each — each with its own token and settings behind the card's gear button (display name, token, remove). **+ Add** in the header opens a dialog that asks which provider to monitor; a new tracker card appears, ready for its token and display name from the card's gear menu.

<img src="../screenshots/usage-add-tracker.png" height="480" alt="Add a tracker dialog" />

Every card shows the 5-hour window (utilization % plus a bar counting down to the reset) and the long window: weekly for Claude, MCP quota with consumed counts (e.g. `26 / 1000`) for z.ai, along with a Live badge and a pause button. The footer tracks the last poll time and interval. When the 5-hour window resets before the next automatic poll, that poll moves forward to 30 seconds after the reset, and the interval counts on from there.

A sound plays when a fresh read shows lower usage than the last one in any window of a tracker, which means the limit was reset. It uses the volume from the sessions settings; volume 0 mutes it. The companion phone app shows a notification for the same event.

Next to the refresh button, every card carries a trigger button (the lightning icon). It sends the tracker's tiny trigger prompt through the `claude` CLI to open a fresh 5-hour window right now: the same idea as a scheduled trigger (see [Scheduling](#scheduling)), fired by hand whenever you want the window to start. The prompt and the model it runs on live in the card's gear settings under **Trigger**. They are prefilled per provider with `what is your name, only name` on the smallest and cheapest model (`haiku` for Claude, `glm-5.3-flash` for z.ai) and the dialog shows the exact command the button runs. The icon pulses while the prompt runs, flashes green when it exits cleanly (the tracker is polled right after, so the new window shows at once), and a failed run prints the exit code and the command's output on the card. The command runs with whichever account your `claude` CLI is logged in with. The companion phone app can fire the same trigger from each usage card's menu (see [Mobile API](#mobile-api)).

Tokens stay on your machine: they are stored only in `usage-pulse-settings.json` inside the app's userData folder and are sent exclusively to the provider their tracker belongs to. For how trackers are stored, the endpoints each provider polls, and how to get a token for each provider, see [trackers.md](trackers.md).

## Active sessions

<img src="../screenshots/sessions.png" height="480" alt="Sessions screen" />

Sessions are discovered locally and on remote SSH hosts. Each card shows the project folder, transcript stats (context tokens, model, branch), how recently it was active, plus pid and uptime. Clicking a card focuses that session's terminal window so you can jump straight to the one waiting for you (macOS, Linux X11). The screen's header sums everything up (`2 sessions · 2 working · 0 waiting · 0 idle · 1 remote`) with a status legend underneath.

OpenCode sessions appear alongside the Claude Code ones, locally and from SSH hosts. When a Claude Code or OpenCode session runs subagents in the background, its card becomes a stacked card with one or two plates peeking out behind it and a bar reading how many subagents are active (for example `3 active subagents · 1 waiting`). Click the bar to list each subagent with its status, its task title, its role and model, and how long it has been running. A parent session counts as working until its subagents are done, and as waiting as soon as one of them needs input, so the finished sound waits for the whole set. An OpenCode session stays visible while it is actively running, has its tab open in an OpenCode terminal (the tui tabs state), was updated within the last two hours, or has a running subagent. A pending question form (the OpenCode equivalent of ask-a-question) or permission request marks the session as waiting for input, an actively generating one as working, and the rest as idle. Each card is tagged with an OpenCode chip instead of Claude Code, with token stats read straight from the OpenCode background service. OpenCode exposes no process id, so those cards show no pid and have no terminal-focus button.

Each session block, here and on the Dashboard, carries a refresh button next to the focus button. It re-reads the sessions right away (skipping the SSH host cache), so the block updates without waiting for the next automatic refresh. When the fresh read still shows the session as working or waiting for input but it is an OpenCode session that has had no activity for 30 minutes, the app asks before it stops the session on its host: a dialog names the session, where it runs (this computer or the SSH host) and how long it has been quiet, with Cancel and Stop session. Stop session interrupts the session through OpenCode (`opencode api session.interrupt` on an SSH host, the local OpenCode service otherwise), which cancels its current step and dismisses a pending question, then reads the sessions once more. This is the way out for a session whose client went away, for example an iteration orphaned by an OpenCode restart and left waiting on a question nobody can answer. Claude Code sessions refresh only: the app has no way to interrupt them. The companion phone app offers the same button on each session row (see [Mobile API](#mobile-api)).

## Overview dashboard

<img src="../screenshots/dashboard.png" height="480" alt="Dashboard screen" />

The landing screen is a combined at-a-glance view: one compact usage card per tracker across the top (5-hour window utilization and time until reset), then a row per running session with its status, project folder, context tokens, model, branch, and last activity. Each usage card carries a refresh button that polls its tracker right away and a trigger button that sends the tracker's trigger prompt, plus a thin progress bar along the bottom border that fills up until the next automatic poll (hidden while the tracker is paused). Next to the window label, a swap button (shown only when the tracker reports both windows) switches the card between the 5-hour window and the long window: weekly for Claude, MCP quota for z.ai. The header label names the window on show, and the icon takes the accent color while the long window is selected. Click a row to focus that session's terminal window. Each session row also carries the per-session refresh button described under [Active sessions](#active-sessions).

## Scheduling

<img src="../screenshots/scheduling.png" height="480" alt="Scheduling screen" />

A provider's 5-hour window opens when your first prompt lands, so a tiny scheduled prompt at 07:00, 12:02 and 17:05 deliberately opens fresh windows that together cover an 8-hour workday — instead of one window that starts whenever you happen to begin and runs out mid-afternoon.

Scheduled triggers registered from the AppImage re-invoke the AppImage file itself, so they keep working after reboots.

On the Scheduling screen a master toggle enables the whole feature; each task lists its command, the weekdays it runs on, and its trigger times, with a status showing whether it is registered with the scheduler. Each task can be run immediately or edited from its row, and the **+ Max 5h windows** preset and the **Plan windows** button both open the window planner (below).

**+** opens the new-trigger dialog: give the trigger a display name and the full shell command it fires, pick the weekdays and trigger times (with Weekdays / Weekend / Every day shortcuts), set a timeout in minutes, and choose whether it registers with the OS scheduler right away.

<img src="../screenshots/scheduling-add-trigger.png" height="480" alt="Add a trigger dialog" />

## Window planner

<img src="../screenshots/scheduling-planner.png" height="480" alt="Plan 5-hour windows dialog" />

The **Plan 5-hour windows** dialog stacks 5-hour usage windows over your workday: set work start, work hours, and lunch start on the dials, then drag the first-trigger slider (15-minute steps). The timeline previews the resulting windows against your work and lunch bars, warns you if the windows miss the edges of the workday, and **Create trigger** writes the computed start times back as a new scheduled task.

## Menu status dots

Red = error on any screen, purple = a session waiting for an answer, orange = usage pace outpacing the window, stale data, or a provider in z.ai peak hours.

## Session sounds

A configurable sound, with volume, for when a session starts waiting and when one finishes.

## Mobile API

<img src="../screenshots/mobile.png" height="480" alt="Mobile screen" />

An opt-in server inside the app streams the same live usage and session data to the Usage Pulse companion app ([usage-pulse-mobile](https://github.com/beecode-rs/usage-pulse-mobile)) on your phone. You pick a port; the phone authenticates with a pairing token (masked, with reveal, copy, and regenerate — regenerating invalidates the old token on its next connection); the screen also lists the connected devices. From your phone, connect to this computer's VPN IP and the port. While the server is enabled, usage trackers keep polling in the background even when the app window is not visible.

The phone can also send a few tracker commands back: each usage card's menu offers refresh, pause or resume auto-refresh, and the same trigger as the desktop's lightning button. The trigger route answers at once and runs the prompt in the background, because the phone's requests time out after five seconds; the run's progress (`isTriggering`) and its failure message (`triggerErrorMessage`) reach the phone with the usage snapshots.

Each session row on the phone carries the same per-session refresh button as the desktop (see [Active sessions](#active-sessions)). `POST /api/session/refresh` (an empty body) forces the fresh read that skips the SSH host cache and answers with the state once that read is done, so the phone can run the stuck check on the result; `POST /api/session/interrupt` (`{ hostId?, sessionId }`, without `hostId` for a session on this computer) stops an OpenCode session where it runs and answers with the state. The phone waits longer for these two than its usual five seconds, because a cache-skipping SSH read or a remote interrupt can take that long.

Every session the phone receives also carries `machineHostname`, the OS hostname of the machine the session runs on (this computer's own hostname for local sessions, and for the sessions of a configured SSH host the last non-empty line the host prints for `hostname` run over SSH): a successful read is kept until the app quits or the host is removed or disabled, a failed or empty read leaves the field absent and is tried again on the next fetch of that host, and a host whose url is edited under the same id is read again.

## Remote desktops

One desktop can monitor the usage trackers of other Usage Pulse desktops, so only one machine has to watch everything. In **Usage > Add tracker** pick **Remote desktop** and give it a unique name, the host or IP, the port, and the access key (the pairing token from the remote desktop's Mobile page). The remote desktop must have its mobile server enabled; **Test connection** checks the address and the key before you save.

The monitoring desktop reads the remote exactly like the phone does: a WebSocket on `/ws` for live usage snapshots, with reconnect backoff and a heartbeat watchdog, and the same HTTP routes for commands. Every tracker of the remote shows up as its own card, its name followed by the remote's name in parentheses (`Claude (work-mac)`) and a stacked-servers icon next to it. Refresh, pause or resume auto-refresh, and the trigger button work on remote cards and run on the remote desktop. The gear of a remote card opens the remote desktop settings (name, address, key, remove); the trackers themselves are configured on the remote desktop. A remote that is unreachable, still connecting, or has no trackers gets a status card with the reason, and its last received tracker values stay on screen until it reconnects.

Remote reading is one level deep. The mobile API only ever serves the trackers this desktop polls itself, so remote trackers are never passed on to the phone or to another desktop that reads this one as a remote, and the mobile API's tracker commands cannot reach them. Only client providers (Claude, z.ai) are read from a remote.

## Update check

The footer links the latest release when a newer version is out.

## Disclaimer

Usage Pulse relies on an undocumented Claude usage endpoint, and its scheduler deliberately fires small prompts to open fresh 5-hour usage windows. Both are use-at-your-own-risk: providers may change or restrict this behavior at any time, and how you use the app is your responsibility under each provider's terms of service.
