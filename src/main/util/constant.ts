import { OS } from '#src/shared/business/enum/os-enum'
import { ScheduleTriggerDayMapper } from '#src/shared/business/enum/schedule-trigger-day-mapper-enum'
import { SessionProviderMapper } from '#src/shared/business/enum/session-provider-mapper-enum'
import { UsageSeverityLevel } from '#src/shared/business/enum/usage-severity-level-enum'
import { type UpdateInstallType } from '#src/shared/business/model/update-model'

const ghosttyBundleId = 'com.mitchellh.ghostty'

const claudeOpenCodeEntrypoint = 'opencode'

const claudeOpenCodePidMarker = '__USAGE_PULSE_CLAUDE_OPENCODE_PID__'

const claudeSubagentsEnvelopeMarker = '__USAGE_PULSE_CLAUDE_SUBAGENTS__'

const claudeSubagentsEventsMarker = '__USAGE_PULSE_CLAUDE_EVENTS__'

const claudeSubagentsMetaMarker = '__USAGE_PULSE_CLAUDE_META__'

const claudeSubagentsSessionMarker = '__USAGE_PULSE_CLAUDE_SESSION__'

const openCodeEnvelopeMarker = '__USAGE_PULSE_OPENCODE_ACTIVE__'

const openCodeSessionsLimit = 100

const openCodeSessionIdPlaceholder = '__USAGE_PULSE_OPENCODE_SESSION_ID__'

const remoteClaudeAgentsCommand = String.raw`bash -lc 'PATH="$HOME/.local/bin:$PATH"; A="$(claude agents --json)" || exit $?; printf "%s\n" "$A"; printf "\n${claudeSubagentsEnvelopeMarker}\n"; shopt -s nullglob; for R in "$HOME/.claude/sessions"/*.json; do grep -qE "\"entrypoint\"[[:space:]]*:[[:space:]]*\"${claudeOpenCodeEntrypoint}\"" "$R" 2>/dev/null && printf "${claudeOpenCodePidMarker}\t%s\n" "$(basename "$R" .json)"; done; SIDS="$(printf "%s" "$A" | grep -oE "\"sessionId\"[[:space:]]*:[[:space:]]*\"[^\"]+\"" | sed -E "s/.*\"([^\"]+)\"\$/\1/" | sort -u || true)"; for SID in $SIDS; do case "$SID" in *[!A-Za-z0-9_-]*|"") continue ;; esac; T=""; D=""; for F in "$HOME/.claude/projects"/*/"$SID".jsonl; do [ -f "$F" ] && T="$F" && break; done; for P in "$HOME/.claude/projects"/*/"$SID"/subagents; do [ -d "$P" ] && D="$P" && break; done; [ -n "$T" ] || [ -n "$D" ] || continue; EVENTS=""; if [ -n "$T" ]; then IDS="$(grep -E "\"type\"[[:space:]]*:[[:space:]]*\"assistant\"" "$T" 2>/dev/null | grep -E "\"name\"[[:space:]]*:[[:space:]]*\"(Agent|Task|SendMessage)\"" 2>/dev/null | grep -oE "\"id\"[[:space:]]*:[[:space:]]*\"[^\"]+\"" 2>/dev/null | sed -E "s/.*\"([^\"]+)\"\$/\1/" | grep -E "^[A-Za-z0-9_-]+\$" | tail -n 50 | sort -u | paste -sd "|" - 2>/dev/null || true)"; PAT="\"name\"[[:space:]]*:[[:space:]]*\"(Agent|Task|SendMessage)\"|\"async_launched\"|\"agentId\"|<task-notification>"; if [ -n "$IDS" ]; then PAT="$PAT|\"tool_use_id\"[[:space:]]*:[[:space:]]*\"($IDS)\""; fi; EVENTS="$(grep -E "\"type\"[[:space:]]*:[[:space:]]*\"(assistant|user|queue-operation)\"" "$T" 2>/dev/null | grep -E "$PAT" 2>/dev/null || true)"; fi; [ -n "$D" ] || [ -n "$EVENTS" ] || continue; printf "${claudeSubagentsSessionMarker}\t%s\n" "$SID"; if [ -n "$D" ]; then for M in "$D"/agent-*.meta.json; do [ -f "$M" ] || continue; AID="$(basename "$M" .meta.json | sed -E "s/^agent-//")"; J="$(dirname "$M")/agent-$AID.jsonl"; FIRST_TS=""; LAST_TS=""; MODEL=""; if [ -f "$J" ]; then FIRST_TS="$(head -n 5 "$J" 2>/dev/null | grep -oE "\"timestamp\"[[:space:]]*:[[:space:]]*\"[^\"]+\"" 2>/dev/null | head -n 1 | sed -E "s/.*\"([^\"]+)\"\$/\1/" || true)"; TAIL_J="$(tail -n 20 "$J" 2>/dev/null || true)"; LAST_TS="$(printf "%s\n" "$TAIL_J" | grep -oE "\"timestamp\"[[:space:]]*:[[:space:]]*\"[^\"]+\"" 2>/dev/null | tail -n 1 | sed -E "s/.*\"([^\"]+)\"\$/\1/" || true)"; MODEL="$(printf "%s\n" "$TAIL_J" | grep -oE "\"model\"[[:space:]]*:[[:space:]]*\"[^\"]+\"" 2>/dev/null | tail -n 1 | sed -E "s/.*\"([^\"]+)\"\$/\1/" || true)"; fi; printf "${claudeSubagentsMetaMarker}\t%s\t%s\t%s\t%s\n" "$AID" "$FIRST_TS" "$LAST_TS" "$MODEL"; tr "\r\n" "  " < "$M" 2>/dev/null || true; printf "\n"; done; fi; printf "${claudeSubagentsEventsMarker}\n"; if [ -n "$EVENTS" ]; then printf "%s\n" "$EVENTS"; fi; done'`

const ghosttyFrontWindowPoll = { count: 20, delayMs: 100 }

const ghosttyFrontWindowWaitSnippet = `    activate
    repeat ${String(ghosttyFrontWindowPoll.count)} times
      delay ${String(ghosttyFrontWindowPoll.delayMs / 1000)}
      if ((id of front window) as text) is targetWindowId then
        return "focused"
      end if
    end repeat
    return "hidden"`

const ghosttyTabFocusScript = `on run argv
  set sessionCwd to item 1 of argv
  set matchRank to item 2 of argv as integer
  set matchIndex to 0
  set targetWindowId to ""
  tell application id "${ghosttyBundleId}"
    repeat with ghosttyWindow in windows
      repeat with ghosttyTab in tabs of ghosttyWindow
        repeat with ghosttyTerminal in terminals of ghosttyTab
          set terminalCwd to working directory of ghosttyTerminal
          if terminalCwd is sessionCwd or terminalCwd is sessionCwd & "/" then
            if matchIndex is matchRank then
              set targetWindowId to (id of ghosttyWindow) as text
              select tab ghosttyTab
              focus ghosttyTerminal
              exit repeat
            end if
            set matchIndex to matchIndex + 1
          end if
        end repeat
        if targetWindowId is not "" then
          exit repeat
        end if
      end repeat
      if targetWindowId is not "" then
        exit repeat
      end if
    end repeat
    if targetWindowId is "" then
      return "missing"
    end if
${ghosttyFrontWindowWaitSnippet}
  end tell
end run`

const ghosttyTtyFocusScript = `on run argv
  set sessionTty to item 1 of argv
  set targetWindowId to ""
  tell application id "${ghosttyBundleId}"
    repeat with ghosttyWindow in windows
      repeat with ghosttyTab in tabs of ghosttyWindow
        repeat with ghosttyTerminal in terminals of ghosttyTab
          if (tty of ghosttyTerminal) is sessionTty then
            set targetWindowId to (id of ghosttyWindow) as text
            select tab ghosttyTab
            focus ghosttyTerminal
            exit repeat
          end if
        end repeat
        if targetWindowId is not "" then
          exit repeat
        end if
      end repeat
      if targetWindowId is not "" then
        exit repeat
      end if
    end repeat
    if targetWindowId is "" then
      return "missing"
    end if
${ghosttyFrontWindowWaitSnippet}
  end tell
end run`

const assetSuffixesByInstallType: Record<UpdateInstallType, string[]> = {
  appImage: ['.AppImage'],
  deb: ['.deb'],
  dev: ['.AppImage', '.deb'],
  dmg: ['.dmg'],
  exe: ['.exe'],
  unsupported: [],
}

const launchdWeekdayByTriggerDay: Record<ScheduleTriggerDayMapper, number> = {
  [ScheduleTriggerDayMapper.FRIDAY]: 5,
  [ScheduleTriggerDayMapper.MONDAY]: 1,
  [ScheduleTriggerDayMapper.SATURDAY]: 6,
  [ScheduleTriggerDayMapper.SUNDAY]: 0,
  [ScheduleTriggerDayMapper.THURSDAY]: 4,
  [ScheduleTriggerDayMapper.TUESDAY]: 2,
  [ScheduleTriggerDayMapper.WEDNESDAY]: 3,
}

const systemdDayByTriggerDay: Record<ScheduleTriggerDayMapper, string> = {
  [ScheduleTriggerDayMapper.FRIDAY]: 'Fri',
  [ScheduleTriggerDayMapper.MONDAY]: 'Mon',
  [ScheduleTriggerDayMapper.SATURDAY]: 'Sat',
  [ScheduleTriggerDayMapper.SUNDAY]: 'Sun',
  [ScheduleTriggerDayMapper.THURSDAY]: 'Thu',
  [ScheduleTriggerDayMapper.TUESDAY]: 'Tue',
  [ScheduleTriggerDayMapper.WEDNESDAY]: 'Wed',
}

const vscodeWindowRaiseScript = `on run argv
  set appBundlePath to item 1 of argv
  set windowIndex to item 2 of argv as integer
  set appId to id of application appBundlePath
  tell application "System Events"
    tell (first application process whose bundle identifier is appId)
      set frontmost to true
      perform action "AXRaise" of window windowIndex
    end tell
  end tell
end run`

const vscodeWindowTitlesScript = `on run argv
  set appBundlePath to item 1 of argv
  set appId to id of application appBundlePath
  tell application "System Events"
    tell (first application process whose bundle identifier is appId)
      set originalDelimiters to AppleScript's text item delimiters
      set AppleScript's text item delimiters to linefeed
      set windowNames to (name of every window) as text
      set AppleScript's text item delimiters to originalDelimiters
      return windowNames
    end tell
  end tell
end run`

export const constant = {
  appBundleRegex: /^(?:-)?(.*?\/[^/]+\.app)\//,
  digitsOnlyRegex: /^\d+$/,
  http: {
    errorBodyMaxLength: 300,
  },
  jsonlTailReader: {
    cacheEntryLimit: 500,
  },
  linuxProcDir: '/proc',
  lsofPidLineRegex: /^p(\d+)$/,
  noTtyColumnRegex: /^\?+$/,
  processLineRegex: /^\s*(\d+)\s+(.+)$/,
  remoteServer: {
    actionTimeoutMs: 90_000,
    maxReconnectDelayMs: 30_000,
    reconnectBaseDelayMs: 1_000,
    requestTimeoutMs: 10_000,
    trackerIdPrefix: 'remote:',
    trackerIdSeparator: ':',
    trailingSlashRegex: /\/+$/,
    urlSchemeRegex: /^[a-z]+:\/\//i,
    watchdogTimeoutMs: 75_000,
  },
  scheduleTrigger: {
    gracePeriodMs: 5_000,
    idRegex: /^[A-Za-z0-9_-]+$/,
  },
  scheduling: {
    launchd: {
      labelPrefix: 'com.usage-pulse.trigger.',
      weekdayByTriggerDay: launchdWeekdayByTriggerDay,
    },
    systemd: {
      dayByTriggerDay: systemdDayByTriggerDay,
      execQuoteTriggerCharacters: new Set([
        ' ',
        '\t',
        '"',
        "'",
        '\\',
        ';',
        ',',
        '?',
        '*',
        '[',
        ']',
        '{',
        '}',
        '$',
        '&',
        '<',
        '>',
        '|',
        '(',
        ')',
        '`',
        '!',
        '#',
        '~',
      ]),
      runningStateRegex: /^(running|degraded|starting|initializing|stopping|maintenance)/,
      unitNamePrefix: 'usage-pulse-trigger-',
    },
  },
  sessions: {
    claudeQuery: {
      openCodeEntrypoint: claudeOpenCodeEntrypoint,
      timeoutMs: 10_000,
    },
    claudeSubagents: {
      agentMetaFileRegex: /^agent-([A-Za-z0-9_-]+)\.meta\.json$/,
      cacheEntryLimit: 500,
      jsonlHeadBytes: 8192,
      jsonlTailBytes: 16384,
      jsonModelRegex: /"model"\s*:\s*"([^"]+)"/g,
      jsonTimestampRegex: /"timestamp"\s*:\s*"([^"]+)"/g,
      parentEventTypeRegex: /"type"\s*:\s*"(assistant|user|queue-operation)"/,
      projectDirSanitizeRegex: /[^a-zA-Z0-9]/g,
      staleClockToleranceMs: 5_000,
      taskNotificationNoteRegex: /<note>([^<]*)<\/note>/,
      taskNotificationStatusRegex: /<status>([^<]*)<\/status>/,
      taskNotificationSummaryRegex: /<summary>([^<]*)<\/summary>/,
      taskNotificationTaskIdRegex: /<task-id>([^<]+)<\/task-id>/,
      taskNotificationToolUseIdRegex: /<tool-use-id>([^<]+)<\/tool-use-id>/,
    },
    focus: {
      ghostty: {
        automationDeniedMessage:
          'to focus the exact Ghostty tab, allow this app to control Ghostty in System Settings > Privacy & Security > Automation',
        bundleId: ghosttyBundleId,
        frontWindowPoll: ghosttyFrontWindowPoll,
        otherDesktopMessage:
          'the terminal is on another desktop or minimized; to let focus jump to it, enable "When switching to an application, switch to a Space with open windows for the application" in System Settings > Desktop & Dock',
        tabFocusScript: ghosttyTabFocusScript,
        ttyFocusScript: ghosttyTtyFocusScript,
        ttySupportProbeScript: `tell application id "${ghosttyBundleId}"
  count of (tty of every terminal)
end tell`,
      },
      linux: {
        focusTool: {
          checkTimeoutMs: 5_000,
          installTimeoutMs: 300_000,
        },
        xdotoolTimeoutMs: 5_000,
      },
      macOs: {
        openAppTimeoutMs: 5_000,
        terminalAppBundleBasename: 'Terminal.app',
      },
      tmux: {
        clientTtyListFormat: '#{client_tty}',
        companionApi: {
          discoveryFileRelativePath: '.tmux-companion/api.json',
          focusTimeoutMs: 2_000,
          host: '127.0.0.1',
          path: '/api/focus',
        },
        companionAppBundleBasename: 'Tmux Companion.app',
        companionOpenTimeoutMs: 5_000,
        companionScheme: 'tmux-companion',
        listPanesFormat: '#{session_name}\t#{pane_pid}\t#{pane_current_path}\t#{session_activity}\t#{pane_title}',
        localSessionNotFoundMessage: 'could not find a terminal app or a tmux session hosting the session process',
        queryTimeoutMs: 5_000,
        remoteSessionNotFoundMessage:
          'could not find a tmux session hosting the session on the remote machine; remote focus supports sessions running inside tmux',
      },
      vscode: {
        accessibilityDeniedMessage:
          'to focus the exact VS Code window, allow this app to control your computer in System Settings > Privacy & Security > Accessibility',
        bundleBasename: 'Visual Studio Code.app',
        systemEventsDeniedMessage:
          'to focus the exact VS Code window, allow this app to control System Events in System Settings > Privacy & Security > Automation',
        titleSeparator: ' — ',
        windowRaiseScript: vscodeWindowRaiseScript,
        windowTitlesScript: vscodeWindowTitlesScript,
        workspaceNameCandidateLimit: 3,
      },
    },
    opencodeQuery: {
      activePath: '/api/session/active',
      authUser: 'opencode',
      formPathSuffix: '/form',
      interruptPathSuffix: '/interrupt',
      invalidSessionIdMessage: 'the session id does not look like an OpenCode session id',
      maxParentDepth: 10,
      missingSessionLookupLimit: 20,
      permissionPathSuffix: '/permission',
      recentSessionWindowMs: 7_200_000,
      serviceFilePathSegments: ['opencode', 'service.json'],
      sessionIdPlaceholder: openCodeSessionIdPlaceholder,
      sessionIdRegex: /^[A-Za-z0-9_-]+$/,
      sessionPathPrefix: '/api/session',
      sessionsLimit: openCodeSessionsLimit,
      sessionsPath: '/api/session',
      timeoutMs: 10_000,
    },
    originOrder: {
      local: 0,
      ssh: 1,
    },
    osascript: {
      timeoutMs: 5_000,
    },
    processAncestry: {
      maxHops: 12,
    },
    providerOrder: {
      [SessionProviderMapper.CLAUDE_CODE]: 0,
      [SessionProviderMapper.OPENCODE]: 1,
    },
    psQuery: {
      timeoutMs: 5_000,
    },
    ssh: {
      claudeOpenCodePidMarker,
      claudeQueryTimeoutMs: 10_000,
      claudeSubagentsEnvelopeMarker,
      claudeSubagentsEventsMarker,
      claudeSubagentsMetaMarker,
      claudeSubagentsSessionMarker,
      connectTimeoutMs: 5_000,
      controlExitTimeoutMs: 5_000,
      controlPersistMs: 60_000,
      controlSocketDirMode: 0o700,
      controlSocketDirName: 'ssh',
      controlSocketHashLength: 16,
      controlSocketPathLimitBytesByOs: {
        [OS.LINUX]: 108,
        [OS.MACOS]: 104,
        [OS.WINDOWS]: 0,
      },
      controlSocketPathReservedCharRegex: /["%]|\$\{/,
      controlSocketPrefix: 'up-ssh-',
      defaultPort: 22,
      hostCacheTtlMs: 15_000,
      hostnameQueryTimeoutMs: 8_000,
      interruptTimeoutMs: 15_000,
      maxBufferBytes: 10 * 1024 * 1024,
      openCodeEnvelopeMarker,
      openCodeQueryTimeoutMs: 30_000,
      remoteAgentsCommand: remoteClaudeAgentsCommand,
      remoteHostnameCommand: 'hostname',
      remoteOpenCodeInterruptCommand: String.raw`bash -lc 'PATH="$HOME/.local/bin:$HOME/.opencode/bin:$PATH"; opencode api session.interrupt --param "sessionID=${openCodeSessionIdPlaceholder}"'`,
      remoteOpenCodeSessionsCommand: String.raw`bash -lc 'PATH="$HOME/.local/bin:$HOME/.opencode/bin:$PATH"; S="$(opencode service status 2>/dev/null)"; if [ -n "$S" ] && [ "$S" != "stopped" ]; then opencode api GET "/api/session?limit=${String(openCodeSessionsLimit)}"; printf "\n${openCodeEnvelopeMarker}\n"; A="$(opencode api GET /api/session/active 2>/dev/null || printf "{\"data\":{}}")"; printf "%s" "$A"; printf "\n${openCodeEnvelopeMarker}\n"; printf "["; SEP=""; for ID in $(printf "%s" "$A" | grep -oE "ses_[A-Za-z0-9]+"); do printf "%s" "$SEP"; opencode api GET "/api/session/$ID/form" 2>/dev/null || printf "{\"data\":[]}"; SEP=","; done; printf "]"; printf "\n${openCodeEnvelopeMarker}\n"; printf "["; SEP=""; for ID in $(printf "%s" "$A" | grep -oE "ses_[A-Za-z0-9]+"); do printf "%s" "$SEP"; opencode api GET "/api/session/$ID/permission" 2>/dev/null || printf "{\"data\":[]}"; SEP=","; done; printf "]"; printf "\n${openCodeEnvelopeMarker}\n"; for P in $(pgrep -x opencode 2>/dev/null); do C="$(tr "\0" " " < /proc/$P/cmdline 2>/dev/null)"; case "$C" in *" run "*|*" serve "*|*" api "*) : ;; *) readlink /proc/$P/cwd 2>/dev/null ;; esac; done | sort -u; else printf "{\"data\":[]}\n${openCodeEnvelopeMarker}\n{\"data\":{}}\n${openCodeEnvelopeMarker}\n[]\n${openCodeEnvelopeMarker}\n[]\n${openCodeEnvelopeMarker}\n"; fi'`,
      remoteProbeCommand: 'true',
      serverAliveCountMax: 3,
      serverAliveIntervalMs: 15_000,
      testTimeoutMs: 8_000,
    },
  },
  sessionsRefreshBackoff: {
    idlePollCount: 3,
    intervalMultiplier: 3,
    maxIntervalMs: 30_000,
  },
  sessionTranscript: {
    cacheEntryLimit: 500,
  },
  systemPower: {
    maxOnlineWaitMs: 30_000,
    onlinePollIntervalMs: 2_000,
    resumeDelayMs: 5_000,
  },
  tcpPort: {
    max: 65_535,
    min: 1,
  },
  tmuxProcessLineRegex: /^\s*(\d+)\s+(\d+)\s*$/,
  tmuxProcessTtyLineRegex: /^\s*(\d+)\s+(\S+)\s*$/,
  twoDigitTimeRegex: /^([0-9]{2}):([0-9]{2})$/,
  update: {
    assetSuffixesByInstallType,
    debInstallCancelledExitCode: 126,
    debInstallUnauthorizedExitCode: 127,
    downloadPartialFileSuffix: '.part',
    installStderrTailMaxLength: 2048,
  },
  usageHistory: {
    databaseFileName: 'usage-pulse-history.sqlite',
    retentionDays: 180,
  },
  usagePoll: {
    fiveHourResetPollDelayMs: 30_000,
    transientRetryDelaysMs: [30_000, 60_000, 120_000],
    transientRetryMinStatus: 500,
    transientRetryStatuses: [429],
  },
  usageSeverityLevelRank: {
    [UsageSeverityLevel.FILLING_UP]: 1,
    [UsageSeverityLevel.HIGH_USAGE]: 2,
    [UsageSeverityLevel.LIMIT_REACHED]: 3,
    [UsageSeverityLevel.NONE]: 0,
  },
  userBinDirPaths: ['~/.local/bin', '/opt/homebrew/bin', '/usr/local/bin'],
}
