# Phase 4 — Agent Chat Workspace (Chat | Chart)

Status: **draft for approval** (written 2026-12-06, spec only; nothing built). Extends `docs/SPEC.md` §3 (UI) and §6 (phases). Everything that already exists (chart, indicators, backtests, drawer, terminal, Auto-Reload) is unchanged unless this document says otherwise.

## 4.0 Idea and goals

Jeremiah's request: a chat interface like Grok Bot or the Claude desktop app. A left pane lists **sessions** (create, switch, manage), the main pane is a **conversation with the coding agent**, and a tab switches to the **chart** when he wants to look at what the agent built.

Goals:

1. Replace "alt-tab to a terminal and run `claude`" with a first-class chat inside the app, on his existing Claude subscription, with the workspace as the working directory so `CLAUDE.md` is auto-loaded.
2. Make the loop tight: ask → agent edits `indicators/*.py` or `strategies/*.py` → Auto-Reload re-runs it → badge on the Chart tab → one click to see it.
3. Keep the agent swappable. He rotates agents when he hits usage limits, so the backend sits behind an `AgentProvider` interface and the UI never knows which agent is behind it.
4. Keep the architecture rules of Phases 1–3: the renderer has no OS access and talks only to the `WorkspaceService` adapter; the main process owns every child process.

### Facts verified on the Mac (2026-12-06, `claude` 2.1.337, model `claude-sonnet-5-5`)

The backend choice in §4.4 rests on these small real tests (about $0.04–0.12 of usage each, run in a temp dir or the repo):

| Check | Result |
|---|---|
| `claude -p --output-format stream-json --input-format stream-json --verbose` | Works. Emits NDJSON: `system` (`init`, `status`, `commands_changed`), `assistant`, `user` (tool results), `rate_limit_event`, `result`. |
| Auth | `system.init.apiKeySource = "none"`: it uses the existing subscription OAuth login. No API key needed. |
| `CLAUDE.md` auto-load | With cwd at the repo and all tools disabled, asked for the default commission and slippage: answered `4.5` and `1`, which exist only in `CLAUDE.md`. |
| Multi-turn in one process | Two user messages sent on stdin to one process gave two `result` events. `system.init` is re-emitted every turn. A long-lived process per chat session works. |
| Streaming | `--include-partial-messages` adds `stream_event` records (`message_start`, `content_block_start/delta/stop`, `message_delta`, `message_stop`). |
| Permissions | `--permission-prompt-tool stdio`: the CLI writes a `control_request` (`subtype: "can_use_tool"`, `tool_name`, `input`, `description`, `permission_suggestions`, `tool_use_id`) and waits. Replying `control_response` `{subtype:"success", request_id, response:{behavior:"allow", updatedInput}}` let a `Write` proceed and the file was created. A read-only `echo` via Bash ran without a prompt. The deny reply format is **not yet verified** (first task of c1). |
| Tool events | `assistant` content has `{type:"tool_use", id, name, input}`; the following `user` message has `{type:"tool_result", tool_use_id, content}`. They pair by id. |
| Interrupt / resume | `system.init.capabilities` lists `interrupt_*` and `msg_lifecycle`. `--resume <session-id>`, `--model`, `--effort`, `--allowedTools`, `--append-system-prompt`, `--include-partial-messages` exist in `claude --help`; resume has been used for Phases 2–3. |
| Rate-limit data | Every turn includes `rate_limit_event.rate_limit_info`: `status`, `rateLimitType: "five_hour"`, `resetsAt` (epoch s), `unifiedWindows.{five_hour,seven_day}.{utilization, resetsAt, status}`. A hit limit arrives as a `result` with `is_error: true`, `api_error_status: 429` and text like `You've hit your 5-hour limit · resets 12:50pm (America/Chicago)` (seen verbatim on 2026-12-05). |
| Agent SDK | `@anthropic-ai/claude-agent-sdk` 0.3.337: `engines.node >= 18.14`, so it would run on Node 20.17 and Electron 39's Node. Peer deps: `zod ^4`, `@anthropic-ai/sdk >=0.93`, `@modelcontextprotocol/sdk ^1.29`. The `claude` CLI itself needs Node >= 22, but the binary is self-contained (`bin/claude.exe`) and already installed. Nothing was installed for this check. |

## 4.1 App shell: views

Top-level **views** are chosen with a segmented control at the left of the top bar and with keyboard shortcuts:

| View | Contents | Shortcut |
|---|---|---|
| **Chat** | session sidebar + conversation (§4.2–4.3) | `Cmd/Ctrl+1` |
| **Chart** | exactly today's chart, legend, drawer, Tab A/B (unchanged) | `Cmd/Ctrl+2` |

`Cmd/Ctrl+Shift+]` / `[` cycles views. `Cmd/Ctrl+N` new session, `Cmd/Ctrl+K` focus session search (Chat view). The last view is persisted in settings (`activeView`, default **Chat**: decision D1).

A third view, **Strategy Lab** (saved backtest runs, side-by-side comparison, parameter sweeps), is **reserved but not built in v1**: the view registry is a list so adding it later changes no layout code. It is listed under non-goals.

Rules:

- **The chart is never unmounted.** `ChartView` currently calls `chart.remove()` on unmount, which would lose the viewport, series and primitives. In Chat view the Chart view stays mounted but hidden with `visibility:hidden; position:absolute; inset:0; pointer-events:none` at its last size (not `display:none`, which reports 0×0). The existing `ResizeObserver` must ignore 0×0 or hidden sizes (`resizeChartPreservingRange` is skipped), and must never call `fitContent()`.
- **Chart state persists across view switches**: `visibleLogicalRange`, selected trade, loaded indicator and backtest overlays, legend toggles, drawer tab and width. Invariant tested in smoke: range before switch == range after returning.
- **Background work continues while hidden**: script watchers, Auto-Reload runs, and backtests keep running and update the stores, so the Chart view is current the moment he switches.
- **Terminal dock** stays available in both views (same state, same toggle, `Ctrl+\``). It spans the bottom of the main area in either view.
- **Keyboard semantics**: the global `Cmd/Ctrl+Enter` = Run Backtest applies **only in Chart view**. In Chat view, `Enter` sends, `Shift+Enter` inserts a newline, and `Cmd/Ctrl+Enter` also sends. `Cmd/Ctrl+R` (Run Indicator) is Chart-view only.
- The Chart view's top bar shows a small **agent status pill** (idle / running / waiting for approval); clicking it returns to Chat.

Layout in Chat view: `[ Sidebar 260px (resizable, 200–420) | Conversation (flex) ]`. Chart view layout is unchanged (no sidebar), which keeps Phase 3 behavior and tests intact. Sidebar width is persisted; reuse `SplitHandle`.

## 4.2 Left sidebar: sessions

A **session** = one conversation with one agent, bound to one agent-side session id.

```ts
interface ChatSession {
  id: string                 // uuid, ours
  title: string              // auto from first message (≤60 chars) until the user renames
  titleSource: 'auto' | 'user'
  createdAt: number; updatedAt: number     // epoch ms
  pinned: boolean
  provider: string           // 'claude-code'
  agentSessionId: string | null   // Claude's session_id, used for --resume
  model: string | null; effort: string | null
  permissionMode: 'ask' | 'auto-edit'
  status: 'idle' | 'running' | 'awaiting-approval' | 'interrupted' | 'error'
  contextChips: ChipState    // which chips are toggled on (§4.3)
  preview: string            // last message, ≤120 chars
}
```

Sidebar features:

- **New session** button (+ `Cmd/Ctrl+N`), **rename** (double-click or `F2`, inline), **delete** (confirm; an 8 s Undo toast, deleted sessions move to `.workshop/trash/`), **pin/unpin**, **duplicate** is not in v1.
- Grouping: **Pinned**, **Today**, **Yesterday**, **Previous 7 days**, **Older** (by `updatedAt`, in the America/Chicago timezone of the system).
- **Search** box (`Cmd/Ctrl+K`): matches titles and message text across sessions (an in-memory index built from `.workshop/sessions/index.json` plus lazily loaded transcripts; highlight the match, jump to the session).
- Each row: title, one-line preview, relative time, a status dot (running = animated, awaiting approval = amber, error = red, interrupted = grey).
- Footer: usage meter (§4.3, five-hour utilization and reset time) and an Agent settings button.

**Persistence** (all under the workspace root, which is the git repo; `.workshop/` is added to `.gitignore`):

```
.workshop/sessions/index.json          # [ChatSession meta] for fast startup, schemaVersion
.workshop/sessions/<id>.json           # { schemaVersion, meta, messages: [...] }
.workshop/attachments/<id>/<file>      # chart screenshots, pasted images
.workshop/trash/<id>.json              # deleted sessions (purged after 30 days)
.workshop/logs/agent-<date>.ndjson     # raw provider lines for debugging (rolling, 5 files)
```

- Writes are **atomic** (temp file + rename, as `write_output` already does) and debounced (≤1 write/s while streaming, immediate on turn end). A corrupt file is moved aside (`*.corrupt`) and the session is dropped from the index, never crashing startup.
- Messages are stored **normalized** (our `ChatMessage` blocks, not raw provider lines). Tool outputs larger than 20 KB are truncated with the original length noted.
- **The agent's own transcript is the source of truth for context**, not ours. Claude Code keeps its own jsonl in `~/.claude/projects/-Users-jt-Desktop-workspace-backtest-workshop/<id>.jsonl`. Ours is the display cache. Side effect (useful): any chat session can be continued from the terminal with `claude --resume <agentSessionId>`. Guard: the app refuses to resume an agent session in-app while another process holds it.
- If `--resume` fails (id unknown or expired), show a banner "Agent context was lost" with **Continue with a summary** (new agent session seeded with the last ~20 messages as quoted context) or **Start fresh**.
- **Restore on launch**: reopen the last active session at the last view; sessions that were `running` at quit are marked `interrupted` and show **Resume** (re-sends nothing; the user decides).
- **Concurrency**: several sessions may exist; at most **3** have a running turn at once (D5). A session's agent process is spawned on first send, kept alive while idle for 10 minutes, then closed (resume restores context). If two sessions run turns at once, each shows a "also running: <title>" chip because both may edit the same files.

## 4.3 Chat pane

**Conversation**

- User messages (plain, with their context chips as small tags) and assistant messages.
- **Streaming markdown**: render deltas from `text_delta` incrementally (batched ≤ 33 ms). GitHub-flavored markdown: headings, lists, tables, task lists, inline code, blockquotes. **No raw HTML**; links open in the system browser through main (http/https only); workspace file references like `indicators/ema.py` or `strategies/foo.py:42` are clickable and open the script in the Chart view's source viewer (§4.5).
- **Code blocks**: language label, **Copy** button, syntax highlighting (reuse the in-app Python tokenizer for `python`; add a small highlighter for `json`, `ts`/`tsx`, `bash`; unknown = plain). Long blocks collapse after 30 lines with "Show all".
- **Thinking** blocks (when the model emits them) render as a collapsed "Thought for 8 s" row.
- Auto-scroll sticks to the bottom only while the user is at the bottom; a "Jump to latest" pill appears otherwise.

**Tool activity, compact and collapsible.** Each assistant turn groups its tool calls into one line `Worked for 42 s · 7 steps ▸` that expands into rows. Rows pair `tool_use` with `tool_result` by id:

| Tool | Collapsed row | Expanded |
|---|---|---|
| `Edit` / `MultiEdit` / `Write` | `Edited indicators/cisd.py +34 −2` (or `Created …`) | unified diff built from the tool input (`old_string`/`new_string`, or a new-file preview), colored; **Open in Chart** (§4.5) when the path is an indicator/strategy |
| `Bash` | ``Ran `npm test` · exit 0 · 3.2 s`` | command, then stdout/stderr (truncated at 20 KB, monospace, scrollable); red when the result is an error |
| `Read` / `Grep` / `Glob` / `LS` | `Read 4 files`, `Searched "FVG"` | list of paths or matches |
| anything else / MCP | `Used <tool>` | JSON input and output |

**Composer**

- Multiline textarea (auto-grow, max ~10 lines), `Enter` send, `Shift+Enter` newline, `Esc` clears an open popover.
- **Stop** button replaces Send while a turn runs (sends the provider's interrupt; falls back to terminating the process and resuming the session on the next send). Messages typed while running are **queued** and sent when the turn ends (shown as a pending bubble, cancellable).
- **Model and effort picker** (per session): populated from `capabilities()` of the provider. For Claude Code: `--model` alias or id and `--effort` level (flag confirmed in `claude --help`). Changing them restarts the process with `--resume` between turns; the choice is stored on the session. The picker is hidden for providers that do not report support.
- **Context chips** above the composer: each is a toggle with a preview popover showing the exact text that will be appended to the user's message (inside a delimited `<workshop-context>` block). A chip is a **snapshot taken at send time**.
  - **Chart**: dataset name, timeframe, loaded window (first/last bar times), visible range converted to times, last price.
  - **Script**: active indicator path (and its current param overrides) and active strategy path. Paths only; the agent reads the files itself.
  - **Last run**: latest indicator run summary (counts of lines/zones/levels/markers, exec ms) and the latest backtest summary (strategy, params, window, net P&L, win rate, profit factor, max drawdown, trades, path to `backtest_output.json`).
  - **Last error**: the current traceback from an indicator or strategy run (`meta.error`), full text. **On by default whenever an error exists** (the common case: "fix this").
  - **Selected trade** (v1.1): the trade highlighted in the log.
  - **Chart screenshot**: captures the chart view (`webContents.capturePage`), saves it under `.workshop/attachments/`, and references the path in the prompt (the agent reads images through its `Read` tool). Pasting or dragging an image or file into the composer attaches it the same way. Arbitrary file attach beyond images is v1.1.
- **Permission / approval UX**, mirroring the allowed-tools model we already use:
  - Mode **Ask** (default): the provider runs with `--permission-prompt-tool stdio` and an allow-list equal to today's `--allowedTools` list (reads, edits, `Bash(npm:*)`, `Bash(python*)`, `Bash(git:*)`, …). Anything outside it produces an **inline approval card** in the transcript: tool name, one-line summary (path, command, or diff preview), and **Allow once**, **Allow for this session** (applies the CLI's `permission_suggestions`, e.g. `setMode acceptEdits`), **Deny** (optional reason sent back to the agent). `Enter` allows, `Esc` denies.
  - Mode **Auto-edit**: file edits inside the workspace are auto-approved; shell commands outside the allow-list still ask.
  - **`--dangerously-skip-permissions` is never offered or passed.** File operations outside the workspace root always ask and are shown in red. The session shows `awaiting-approval` until answered; pending approvals are denied if the app quits.
  - The allow-list and mode live in settings (`agentAllowedTools`, default permission mode) and can be edited in the Agent settings popover.
- **Usage and errors** (all through the normalized `error` and `rate_limit` events, never raw text):
  - **Usage limit reached** (429 `is_error` result, or `rate_limit_event.status` not `allowed`): a banner pinned above the composer: "Claude usage limit reached. Resets 12:50 PM CST (in 2 h 4 m)." with a live countdown, the unsent draft preserved, **Retry** (disabled until reset), **Auto-retry at reset** toggle (off by default), and **Switch agent** when another provider is available (§4.4). The reset time is converted to the user's timezone.
  - **Usage meter** in the sidebar footer: five-hour utilization bar and reset time from `rate_limit_event`; turns amber at 80%.
  - **Login expired / not logged in** (an auth error result): banner with **Open terminal and run `claude`** (opens the dock and types `claude` for him to log in). The app never reads, stores or sends credentials or tokens.
  - **CLI not found / crashed / protocol error**: banner with the detail and **Retry**; raw lines are in `.workshop/logs/`.
  - **Mac slept or the process died mid-turn**: the turn is marked `interrupted`; **Resume** re-opens the agent session.
- Cost and token counts from `result` are stored but hidden by default (subscription, not metered); a setting shows duration and cost per turn.

## 4.4 Agent backend

**Recommendation: `ClaudeCodeProvider` that drives the installed `claude` CLI in headless stream-json mode**, one long-lived child process per active chat session, wrapped in an `AgentProvider` interface. Reasons:

1. **Verified end to end here** (§4.0): subscription login (no API key), `CLAUDE.md` auto-load, multi-turn over stdin, partial-message streaming, permission round-trip, interrupt capability, `--resume`.
2. **Zero new dependencies**: `claude` is already installed and is what the terminal and our orchestration use. The SDK adds three peer dependencies (`zod 4`, `@anthropic-ai/sdk`, `@modelcontextprotocol/sdk`) and Electron/asar packaging concerns for the bundled binary.
3. **Same protocol underneath.** The SDK wraps this same CLI. Choosing the CLI first loses nothing: a `ClaudeSdkProvider` can be added behind the same interface later if the NDJSON protocol churns (typed messages and a `canUseTool` callback are the SDK's real advantages). The SDK's Node requirement (`>= 18.14`) is not a blocker either way.
4. **Per-session resume** by Claude session id gives free context continuity and terminal interop.

Caveats to carry into the build (decision D6 and risks in §4.9): Anthropic's SDK docs state that third-party developers may not offer claude.ai login or rate limits for their own products; this app is a personal, local tool that shells out to the user's own logged-in CLI exactly like his terminal, and it must never handle or embed credentials or be distributed with login support. Separately, Anthropic's help center announced (June 2026) that `claude -p` and SDK usage would move to a separate monthly credit, then **paused** that change; today it still draws from the normal subscription limits, but that can change, so the usage banner and meter are not optional.

**`AgentProvider` interface** (main process, `src/main/agent/`; shared types in `src/shared/agent.ts`):

```ts
interface AgentProvider {
  readonly id: string                      // 'claude-code' | 'mock' | future 'codex'
  readonly label: string
  capabilities(): { resume: boolean; interrupt: boolean; permissions: boolean;
                    modelPicker: boolean; effortPicker: boolean; images: boolean; models?: string[] }
  detect(): Promise<{ available: boolean; version?: string; loggedIn?: boolean; detail?: string }>
  start(opts: { sessionId: string; cwd: string; resumeId?: string; model?: string; effort?: string;
                permission: { mode: 'ask' | 'auto-edit'; allowedTools: string[] } }): AgentRun
}
interface AgentRun {
  readonly agentSessionId: Promise<string>
  send(turn: { text: string; attachments?: { path: string }[] }): void
  interrupt(): Promise<void>
  respondPermission(requestId: string, d: { allow: boolean; remember?: boolean; message?: string }): void
  onEvent(cb: (e: AgentEvent) => void): () => void
  close(): Promise<void>
}
type AgentEvent =
  | { type: 'session'; agentSessionId: string; model: string }
  | { type: 'text_delta'; messageId: string; text: string }
  | { type: 'thinking_delta'; messageId: string; text: string }
  | { type: 'message_done'; messageId: string }
  | { type: 'tool_use'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; id: string; ok: boolean; output: string }
  | { type: 'permission_request'; requestId: string; toolUseId: string; tool: string; input: unknown; suggestions?: unknown[] }
  | { type: 'turn_done'; durationMs: number; costUsd?: number; stopReason: string }
  | { type: 'rate_limit'; status: string; resetsAt?: number; utilization?: number }
  | { type: 'error'; kind: 'usage_limit' | 'auth' | 'cli_missing' | 'network' | 'protocol' | 'crash'; message: string; resetsAt?: number }
```

- **ClaudeCodeProvider** spawns `claude -p --input-format stream-json --output-format stream-json --verbose --include-partial-messages --permission-prompt-tool stdio [--resume <id>] [--model m] [--effort e] --allowedTools <list>` with cwd = workspace root and the same PATH/env builder as the terminal (`terminalEnv.ts`, `~/.local/bin` first, npm/Electron noise stripped). The executable is resolved once in main and is **not** user-supplied; arguments are built from enums and validated settings.
  - A tolerant NDJSON reader (handles split chunks, ignores and logs unknown event types, so a CLI update cannot crash the app) feeds a **normalizer** that maps raw lines to `AgentEvent`. Partial `stream_event` deltas drive `text_delta`; the final `assistant` message reconciles any gap.
  - Idle reaper (10 min), kill-on-quit (no zombie processes, verified with `ps` in tests as for the pty), crash → `error{crash}` and a fresh `--resume` on next send.
  - The 429 `result` and `rate_limit_event` map to `error{usage_limit, resetsAt}` and `rate_limit`.
- **MockProvider** (tests and the smoke): replays scripted JSONL fixtures (recorded once from a real run in c1, scrubbed) with configurable timing, can emit tool use, approvals, errors and a usage-limit result, and can really edit a temp indicator so the watcher fires. `WORKSHOP_AGENT=mock` selects it; it is the only provider the default test and smoke runs use.
- **Future providers** (e.g. Codex CLI or another agent): implement `AgentProvider`; unsupported features are simply reported false in `capabilities()` and the UI hides them. Sessions record their `provider`, so history from different agents coexists, and **Switch agent** on the limit banner can start a new session on another provider carrying a summary of the conversation. No Codex implementation is specified in v1.
- **IPC and adapter** (renderer stays OS-free): extend `WorkspaceService` (or add `AgentService` next to it) with `detectAgents`, `listSessions`, `loadSession`, `createSession`, `renameSession`, `deleteSession`, `pinSession`, `searchSessions`, `sendMessage(sessionId, text, chips, attachments)`, `interrupt`, `respondPermission`, `setSessionOptions`, `getUsage`, `onAgentEvent`. Channels `agent:*`; main → renderer text deltas batched to ≤ 33 ms; main validates every input (ids, lengths ≤ 200 k chars, enum values). `architecture.test.ts` keeps forbidding renderer access to the bridge outside the Electron adapter.
- **Security notes**: the agent has the same shell access as the terminal, as the user; file links are honored only inside the workspace root (normalized path plus realpath check); markdown is sanitized; prompts and transcripts stay local in `.workshop/` (gitignored) and are never logged at info level; the app never touches credentials.

## 4.5 Chart integration

The loop already works without any new plumbing: the agent writes `indicators/x.py`, the watcher fires, the script runs, the chart updates and keeps its viewport. Phase 4 adds the visibility around it:

- **Open in Chart** on every tool row that edited an indicator or strategy: sets the active indicator (or strategy) and switches to Chart view. If it is already active, it just switches.
- **Notification badge** on the Chart tab when output changes while the Chart view is hidden: a dot with a count of runs since last viewed, red when the latest run errored; tooltip "cisd_type2.py · Synced 150 ms · 12 zones". Cleared on switching to Chart.
- **Inline "Chart updated" chip** appended to the transcript when an agent edit leads to a run ("indicator re-ran: 40 zones, 20 levels · View"); on error, "run failed · View error".
- **After-edit behavior** setting: *Stay in Chat* / *Badge only* (default) / *Auto-switch to Chart*. Auto-switch happens only at **turn end**, only if the run succeeded, and never while the composer has focus or text.
- **Chart → Chat**: the error toast gets **Send to Chat** next to Copy Traceback (creates a message with the Last-error chip in the active session and switches to Chat). *Discuss this trade* from the trade log is v1.1.
- Backtests keep following the existing Auto-Reload rules (a strategy save re-runs and updates Tab B).
- Clickable `path:line` references in assistant text open the script in the Chart view's read-only source viewer at that line.

## 4.6 Non-goals for v1

In-app code editing; an in-app MCP server that lets the agent call "run indicator", "get chart context" or "take screenshot" (strongly recommended for v2: it would turn the chart into an agent tool); Strategy Lab view; multi-window; voice; sharing or exporting sessions; LLM-generated session titles (costs usage); cloud sync; mobile/web build of the chat; a real Codex provider; message branching/editing; image generation; auto-compaction UI and a context-window meter (the CLI compacts on its own); `--dangerously-skip-permissions`; any handling of credentials.

## 4.7 Acceptance criteria

1. Top bar shows Chat | Chart; `Cmd/Ctrl+1/2` switch; the last view is restored after relaunch.
2. Switching Chart → Chat → Chart leaves `visibleLogicalRange` identical (smoke asserts equality), without calling `fitContent`, and the legend toggles, drawer tab/width, selected trade, and overlays are unchanged. Script and backtest runs triggered while in Chat update the Chart view.
3. The terminal dock toggles from both views and keeps its sessions.
4. Sidebar: create, rename, delete with undo, pin, search by title and message text, grouped by date; the list and the last open session survive a restart; corrupt session files do not break startup.
5. A message sent in a session streams markdown token by token; code blocks have working Copy; tool calls appear as compact rows; edits show a correct diff; Bash shows command and output.
6. Stop interrupts a running turn within 2 s and the session remains usable.
7. Permissions: an outside-allow-list tool pauses the turn with an approval card; Allow, Allow-for-session and Deny each behave correctly and are reflected to the agent; `--dangerously-skip-permissions` is never passed (unit-tested on the argv).
8. Context chips: each toggles into the sent prompt, the popover shows the exact appended text, "Last error" is on by default when an error exists, and the chart screenshot attaches by path.
9. Usage-limit and auth errors show the correct banner with a live countdown in America/Chicago time; the draft is preserved; no raw JSON is shown.
10. With a real provider: a turn can resume a prior session by id; `CLAUDE.md` rules are visible in behavior; a chat-created session can be continued with `claude --resume` in the terminal.
11. An agent edit to an indicator causes the Chart badge to appear when hidden, **Open in Chart** works, and the after-edit setting behaves as configured.
12. No renderer file references the bridge (architecture test), no `claude` processes remain after quit or session delete, and no tests or smoke runs contact the real agent.

## 4.8 Test plan

**Unit (vitest, no native, no network, no real agent):**

- `normalizer`: recorded real-run fixtures → expected `AgentEvent` sequences (text, thinking, tool use/result pairing, permission request, turn done, 429, auth, unknown event types ignored).
- NDJSON reader: split and merged chunks, invalid lines, very long lines.
- Provider argv/env builder: flags per options, allow-list, `--resume`, **never** `--dangerously-skip-permissions`, PATH prefixing.
- Permission mapping: allow, deny, remember, unknown request id, double reply.
- Session store: atomic write, debounce, corrupt file recovery, schema migration, truncation of large tool output, search, date grouping (timezone edges), pin/rename/delete/undo/trash purge, restore of `running` as `interrupted`.
- Chip builders (exact text), markdown sanitizer (no HTML, no `javascript:` links), diff builder, path-link resolver (workspace confinement and traversal attempts), shortcut handling (`Cmd+Enter` semantics per view), view store, layout clamps, usage parsing and countdown formatting.
- Architecture test stays; add: no `child_process` in the renderer.

**Integration**: MockProvider through real IPC handlers and the main-process session manager: send → stream → persist → reload; approval round trip; interrupt; usage-limit; process cleanup.

**Smoke** (`npm run smoke`, new pass `chat`, `WORKSHOP_AGENT=mock`, extends the existing runner): create two sessions and switch; send a message and see it stream; assert a tool row and diff for a mock edit of a **temp copy** of an indicator; approval allow and deny; Stop; the usage-limit banner; restart persistence (reuse the persist-set/persist-check mechanism); view switch with the viewport-equality assertion before and after; the badge appears when the mock edit fires the watcher while hidden; Open in Chart; the terminal dock toggles from Chat. New lines: `SMOKE_CHAT_OK …`, `SMOKE_CHAT_VIEW_OK range_unchanged=1`, `SMOKE_CHAT_BADGE_OK`, `SMOKE_CHAT_LIMIT_OK`, `SMOKE_CHAT_PERSIST_OK`. Screenshots: `chat`, `chat-tools`, `chart-badge`. Existing passes must still end in `SMOKE_ALL_OK`.

**Live protocol check** (manual, not in `npm run smoke`): `npm run agent:live-check` runs one real turn and one `Write` approval against `claude` (about $0.05) to catch CLI protocol drift. It exits non-zero on mismatch and is run before relying on an upgraded CLI.

## 4.9 Steps, estimate, risks

Steps are sized like the earlier Claude Code steps (one prompt, one commit, verified by typecheck, build, vitest, pytest and smoke).

| Step | Scope | Commit message |
|---|---|---|
| **c1 Agent backend** | `shared/agent.ts` types; `AgentProvider`; `ClaudeCodeProvider` (spawn, NDJSON reader, normalizer, permission round trip incl. verifying the deny reply format, interrupt, rate-limit and error mapping, idle reaper, kill on quit); `MockProvider` + fixture recorded from one real run; IPC and adapter methods (`sendMessage`, `interrupt`, `respondPermission`, `onAgentEvent`, `detectAgents`); unit and integration tests; `agent:live-check` script. No UI. | `Phase 4.1: AgentProvider, Claude Code stream-json provider, mock provider, IPC` |
| **c2 Session store** | `.workshop/` layout, atomic store, index, search, trash, restore and `interrupted` handling, settings fields (`activeView`, `sidebarWidth`, agent prefs), `.gitignore`; IPC and adapter methods; tests. No UI. | `Phase 4.2: chat session persistence` |
| **c3 App shell** | View registry, top-bar segmented control and shortcuts, keep-mounted hidden Chart view, 0×0 resize guard, per-view keyboard semantics, terminal dock across views, agent status pill, persisted `activeView`; smoke for viewport equality across switches. | `Phase 4.3: Chat|Chart views, chart state preserved, shortcuts` |
| **c4 Sidebar + chat pane** | Session sidebar (new, rename, delete+undo, pin, search, date groups, status dots, resizable), conversation with streaming markdown, code blocks with copy and highlighting, thinking rows, tool-activity groups with diffs and Bash output, composer with Stop and queueing, auto-scroll behavior. Wired to the Mock provider and the real one. | `Phase 4.4: session sidebar and streaming chat UI` |
| **c5 Context, permissions, limits** | Context chips (chart, script, last run, last error, chart screenshot, pasted images) with exact-text popovers, model/effort picker, approval cards and permission modes + Agent settings popover, usage-limit/auth/CLI banners with countdown and usage meter. | `Phase 4.5: context chips, approvals, usage-limit handling` |
| **c6 Chart integration + smoke + docs** | Open in Chart, badge, inline chart-updated chip, after-edit setting, Send to Chat from the error toast, clickable `path:line`; full `chat` smoke pass and screenshots; README and SPEC updates; acceptance walk-through. | `Phase 4.6: chart integration, chat smoke, docs` |

### Time estimate (wall clock, building the way we have been working)

**Calibration from Phases 1–3** (NOTES.md, `.orchestrator/logs/*.json`, git times): Claude Code step durations were 6–19 min in Phase 1 (~50 min wall clock), 8–55 min in Phase 2 (`q1` 8, `q2` 28, `q2b` 36, `q3r` 9, `q4` 55; ~2.8 h of Claude Code time), and 12–15 min each in Phase 3 (`r1` ~21 incl. one interrupted run, `r2` ~15; ~40 min for the two). The slow Phase 2 steps ran while Docker Desktop was using ~400% CPU on the Mac. My verification (typecheck, build, vitest, pytest, smoke) took 3 min on an idle Mac and 10 min on a loaded one. Median step ≈ 25 min of Claude Code + ≈ 8 min verification + ≈ 5 min launch/poll/merge/push.

| Step | Claude Code | Verify + fixes | Step total (expected) | Range |
|---|---|---|---|---|
| c1 Agent backend | 35–60 min | 6–10 | ~55 min | 40–80 |
| c2 Session store | 20–35 | 5–8 | ~35 min | 25–50 |
| c3 App shell | 25–45 | 8–12 | ~50 min | 35–65 |
| c4 Sidebar + chat pane | 45–75 | 8–12 | ~75 min | 55–100 |
| c5 Context, permissions, limits | 35–60 | 8–12 | ~60 min | 45–80 |
| c6 Chart integration + smoke + docs | 35–60 | 10–15 | ~60 min | 45–80 |
| **Total (uninterrupted)** | | | **≈ 5 h 35 min** | **≈ 4 h – 7 h 30 min** |

Add-ons that are *not* in that total: a usage-limit stall (up to the 5 h window, 12:50-style waits like on 2026-12-05); each Mac sleep or disconnect (+30–90 min; we lost ~45 min once in Phase 3 and hours in Phase 2); protocol surprises (+30–60 min, concentrated in c1 and c5). Realistic planning range **6–8 h**, bad case **12 h+** if a limit hits mid-way.

**Rough guess — Claude 5-hour windows:** Phase 2–3 plus his interactive sessions hit the 5-hour limit on 2026-12-05 (reset 12:50 PM CST); the long orchestration session re-reads ~765 k cached tokens every turn, which makes each step far more expensive than the work itself. Phase 4 is roughly 3× Phase 3's scope. With the existing session: **~2–3 windows**. With a **fresh Claude Code session** for Phase 4 (CLAUDE.md now carries the context): **~1.5–2 windows**. Limits are shared with anything else he runs on the subscription (the VS Code Claude sessions on the Mac count too).

**Suggested schedule:** if started right now (≈ 12:50 AM CST), the uninterrupted expectation is done ≈ 6:30 AM, but it needs the Mac plugged in, awake and online all night. Lower-risk split: **tonight c1–c2** (backend and persistence, no UI, ~1.5 h) and **tomorrow c3–c6**.

### Main risks

1. **stream-json quirks**: events re-emitted per turn (`init`), partial-message ordering, tool results arriving as `user` messages, the deny reply format, interrupt semantics, event types that change between CLI versions. Mitigation: tolerant reader, recorded fixtures, live-check script, provider interface.
2. **Usage limits mid-build** (and mid-chat): banner, meter, retry-at-reset, switch agent; build steps are individually committed so a stall loses at most one step.
3. **Mac sleeping or dropping**: processes die; `caffeinate -i` for builds; interrupted-turn handling in the app.
4. **Hidden chart sizing**: lightweight-charts at 0×0 can corrupt the viewport; mitigated by keep-mounted and the resize guard, and enforced by a smoke assertion.
5. **Markdown and streaming performance** with large tool outputs (batching, truncation, virtualized long transcripts if needed).
6. **Terms and billing changes** for scripted subscription use (§4.4): personal local tool only; no credential handling; watch for the paused June 2026 policy changing.
7. **Concurrent agents editing the same files** (two chat sessions, or chat plus terminal): surfaced with chips, not prevented.

## 4.10 Decisions for Jeremiah

- **D1** Default view on launch: Chat (proposed) or Chart.
- **D2** Backend: headless `claude` CLI now with the SDK as a later drop-in (proposed), or the Agent SDK from the start.
- **D3** Fresh Claude Code session for Phase 4 (proposed: cheaper on usage) or continue the existing orchestration session.
- **D4** Start now (needs the Mac awake overnight) or split: backend tonight, UI in the morning (proposed).
- **D5** Maximum concurrent running turns: 3 (proposed) or 1.
- **D6** Acknowledge the third-party/subscription terms caveat and that the app stays personal and local.
- **D7** Chart screenshot attachment in v1 (proposed, high value for discretionary work) or defer to v1.1.
- **D8** Permission default: Ask with the current allow-list (proposed) or Auto-edit.
- **D9** Whether to let the Grok Build cloud agent build the UI-heavy steps (c3, c4) instead of Claude Code, to spare Claude usage (it built the resizable panel and terminal).
