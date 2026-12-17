# Development notes

Technical notes for the Backtest Workshop app. For an introduction, see the [README](../README.md).

Desktop workstation for turning discretionary price-action ideas into Python indicators and backtests
(see `docs/SPEC.md`). Electron + React shell, local NQ data loader with a parquet cache, a lightweight-charts
candlestick chart, live indicator reload, backtests, a resizable side panel, and an integrated terminal.

## Stack
Electron 39.8.10 (pinned) · React 19 · TypeScript (strict) · Tailwind v4 (`@tailwindcss/vite`) · Zustand ·
lightweight-charts 5 · Vite 6 · Vitest 4 — and a Python 3.12 package `workshop` (databento, pandas, pyarrow).

**Node 20.17 constraints.** Vite 6 and `@vitejs/plugin-react` 4 are used because newer majors need Node ≥ 20.19/22.
Electron is pinned to 39.x: 40+ depends on `@electron/get` 5 (ESM-only, Node ≥ 22.12), whose installer fails on
Node 20.17. Build setup: plain Vite (renderer) + esbuild (bundled with Vite) for main/preload, driven by
`scripts/build.mjs` / `scripts/dev.mjs` (`electron-vite` was skipped: every version supporting Vite 6 declares Node ≥ 20.19).

Known `npm audit` findings that can't be fixed under Node 20.17: `electron` (advisories fixed only in Electron ≥ 43/45)
and its installer dependency `extract-zip`. Mitigations: contextIsolation, sandbox, no nodeIntegration, strict CSP in
production builds, no remote content/webviews. Revisit when Node is upgraded.

## Setup
```bash
python3.12 -m venv .venv
.venv/bin/pip install -e python      # installs the `workshop` package + databento/pandas/pyarrow/pytest
npm install                          # also rebuilds node-pty for Electron 39 (see below)
```

`npm install` runs `electron-rebuild` so the terminal's native module (`node-pty`) matches **Electron 39.8.10**,
not the system Node. That compile needs a C++ toolchain and Python 3:

- **macOS:** Xcode command line tools (`xcode-select --install`). Apple silicon and Intel both rebuild for the Electron binary npm just downloaded.
- **Linux:** `build-essential` and `python3`.

If the rebuild fails, the chart still launches and the terminal panel shows the error. Fix the toolchain and run `npm run rebuild:native`. Do not upgrade Electron or Node to get past it — Electron stays pinned at 39.8.10 because 40+ does not install on Node 20.17, and `@electron/rebuild` is pinned at 3.7.2 because 4.x requires Node ≥ 22.12.

## Run
```bash
npm run dev          # Vite dev server + Electron (hot reload for the renderer)
npm run build        # dist/main, dist/preload, dist/renderer
npm run typecheck    # tsc --noEmit for main/preload, renderer, node configs and tests
npm test             # vitest (adapter, stores, ET formatter, viewport helper, architecture rule)
npm run test:py      # pytest (resampling, front-month selection, loaders, real-data integration)
npm run smoke        # end-to-end smoke test, see below
```
The default dataset is the Databento directory
`/Volumes/My Passport/HistoricalData/NQ-5-Year_data-per-day/GLBX-20261202-SXPDMNKRXE` ("NQ continuous (Databento 1m)").
If the volume isn't mounted the app shows a non-blocking message; use **Open file…** (`.parquet`/`.csv`) or
**Open folder…** (a Databento dir) in the dataset menu instead.

### Smoke test (`npm run smoke`)
Builds, then launches the app eight times with `WORKSHOP_SMOKE=1` (each with a hard timeout, isolated `userData`):
1. **main** – loads the default dataset at 5m then 1h through the normal renderer → service → Python path, checks the
   48px top bar isn't clipped/wrapped and that the Auto-Reload label reads exactly "Auto-Reload", prints
   `SMOKE_OK …` / `SMOKE_INDICATOR_OK …` / `SMOKE_LAYOUT_OK`, measures save → applied latency (`SMOKE_PERF`), exercises
   every overlay kind and the viewport after each timeframe switch, writes `$TMPDIR/backtest-workshop-smoke.png`.
2. **indicators** – the combined `demo_all.py` (a temp copy) on 5m, zoomed to a recent window: `SMOKE_IND_OK` (counts of
   lines/zones/levels/markers/panes), the drawer's parameter panel and source viewer, typing into a parameter field
   (`SMOKE_PARAMS_OK`), a real file save with detection latency, round trip and an unchanged viewport
   (`SMOKE_WATCH_OK`), then a syntax error: status, toast, highlighted line, clipboard content (`SMOKE_CLIPBOARD_OK`,
   `SMOKE_ERR_OK`) and recovery (`SMOKE_ERR_RECOVERED`). Screenshots: `…-smoke-indicators.png`, `…-smoke-error.png`.
3. **backtest** – a temp copy of `strategies/ema_cross.py` on the 5m default window. The real **Run Backtest** button:
   Tab B opens by itself, the viewport is unchanged, trades (connectors + SL/TP boxes) are really painted
   (`SMOKE_BT_OK trades= net_pnl= win_rate= pf= max_dd= exec_ms= total_ms= painted_trades= range_unchanged=1`); a trade-log
   row near the middle of the log (not rendered until scrolled to, and off-screen on the chart) is clicked and the chart
   scrolls so the trade is centred with the SAME zoom (`SMOKE_BT_JUMP_OK trade= visible_before= visible_after= centered=1`);
   Down arrow steps to the next trade (`SMOKE_BT_NAV_OK`); a syntax error saved into the strategy shows the toast, the
   banner and the highlighted source line while the last trades stay (`SMOKE_BT_ERR_OK`); the fix and one more plain save
   re-run by themselves with the viewport unchanged (`SMOKE_BT_ERR_RECOVERED`, `SMOKE_BT_WATCH_OK`). Screenshots:
   `…-smoke-backtest.png` (Tab B: cards + equity + log), `…-smoke-tradelog.png` (selected trade), `…-smoke-backtest-error.png`.
4. **persist-set** – sets theme=light and timeframe=15m through the store.
5. **persist-check** – a fresh process with the same `userData` prints `SMOKE_PERSIST_OK theme=light tf=15m`.
6. **terminal** – does **not** load market data. It draws a few synthetic candles, opens the bottom terminal, runs a
   `printf` whose output is `SMOKE_TERMINAL_PING`, drags the side panel wider, and checks the chart's visible logical
   range is unchanged (`SMOKE_TERMINAL_OK … range_unchanged=1`). Screenshot while both are open:
   `$TMPDIR/backtest-workshop-smoke-terminal-open.png`. `npm run smoke -- --only=terminal` runs just this pass.

The smoke `userData` folder is reset before and after. `npm run smoke -- --size=1024x720` exercises a narrow window.
7. **chat** – mock agent only (`WORKSHOP_AGENT=mock`), no market data. Synthetic candles, Chat | Chart with an unchanged
   viewport (`SMOKE_CHAT_VIEW_OK range_unchanged=1`), two sessions and a streamed reply (`SMOKE_CHAT_OK`), an approval
   deny, the usage-limit banner (`SMOKE_CHAT_LIMIT_OK`), and a Chart-tab badge after a mock edit (`SMOKE_CHAT_BADGE_OK`).
8. **chat-persist** – a fresh process reads those sessions back (`SMOKE_CHAT_PERSIST_OK`).

## Chat (Phase 4)

The window opens on **Chat** (change it with the Chat | Chart control, or `Cmd/Ctrl+1` and `Cmd/Ctrl+2`). The chart stays
mounted while you chat, so zoom, overlays, the drawer, and a running backtest are still there when you switch back.
`Cmd/Ctrl+Enter` sends in Chat and runs a backtest on the Chart. `Cmd/Ctrl+R` runs the indicator only on the Chart.

Sessions live in `.workshop/` inside the repo (gitignored): a sidebar to create, rename, pin, search, and delete (8s undo).
The conversation streams from the `claude` CLI already logged in on this machine (`claude -p` stream-json). It uses the
repo as its working directory, so `CLAUDE.md` is loaded. The app never reads or stores credentials. Set `WORKSHOP_AGENT=mock`
to replay a scripted agent instead; tests and smoke do that and do not contact Claude.

Tool calls show as one collapsed row. Edits of `indicators/` or `strategies/` can be opened on the chart. Context chips
above the composer (Chart, Script, Last run, Last error, Screenshot) append a `<workshop-context>` block. Last error turns
on when a run fails, and the error toast has **Send to Chat**. Ask is the default permission mode; `--dangerously-skip-permissions`
is never passed. A usage-limit banner counts down to the reset. `npm run agent:live-check` runs one real turn against the
CLI (manual; it spends a little usage) to catch protocol drift.

Details: `docs/SPEC-phase4-chat.md`.

## Resizing the side panel

The divider between the chart and the right-hand drawer (script, parameters, backtest results) is a drag handle.

- **Drag** it left or right. The handle highlights on hover and while dragging. The drawer stays between **280 px and 720 px**, and will not eat the chart down past about 360 px when the window is wide enough to avoid that.
- **Double-click** the handle to reset to **384 px**. Arrow keys nudge it when the handle is focused.
- The width is stored in `settings.json` next to theme and timeframe, and restored on the next launch.
- The chart resizes with the pane and **does not call `fitContent()`**. The visible logical range (the same candles, the same zoom) is put back after every resize, including when the terminal panel changes the chart's height.

## Integrated terminal

A login shell inside the window, for running Claude Code (`claude`, typically `~/.local/bin/claude` on macOS arm64) without leaving the chart.

- **Open / close:** the `>_` button in the top bar, or **Ctrl+`** (same chord on macOS and Linux; Cmd+` is not used). Closing the panel kills the pty. Quitting the app kills it too. Open it again for a fresh shell.
- **Shell:** `$SHELL -l` (zsh or bash). Login profiles run, then an interactive shell stays up with `~/.local/bin` at the front of `PATH`, so `claude` is found even when the app was not launched from a terminal. The working directory is the workspace root (the repo, when you run `npm run dev`).
- **Resize:** drag the top edge of the panel. Height is between **120 px and 560 px** (and leaves the chart at least ~160 px when it can). Double-click resets to **240 px**. Open/closed and the height are persisted.
- **Theme:** the terminal colors follow the app's dark / light theme.
- **Copy / paste:** select text and press **Ctrl+C** or **Cmd+C** to copy (Ctrl+C with nothing selected still sends interrupt). **Ctrl+V**, **Cmd+V**, or right-click pastes. Ctrl+Shift+C / Ctrl+Shift+V work as well.
- **Full-screen TUIs** (Claude Code) get a real pty size: xterm.js measures the panel and the main process calls `pty.resize`, so the alternate screen fits the panel. Dragging the panel sends a new size.

The renderer never spawns the process. xterm.js draws the screen; `node-pty` runs in the main process behind `WorkspaceService` (same IPC adapter as the Python bridge). If `node-pty` was not rebuilt for Electron 39, the panel prints the `npm run rebuild:native` instructions instead of a shell.

## Architecture
- `src/main` Electron main: settings (`userData/settings.json`), dialogs, `PythonBridge`, and the terminal pty (`node-pty`).
- `src/preload` the only bridge: a minimal typed API on `window.workshopBridge` (contextIsolation on, nodeIntegration off).
- `src/renderer` React app. Components and Zustand stores talk **only** to `WorkspaceService`
  (`services/WorkspaceService.ts`); `ElectronWorkspaceService` is the single file allowed to touch the bridge
  (enforced by `architecture.test.ts`), so a web adapter can replace it later.
- `src/shared` types shared by all three (OHLCV, Timeframe, IndicatorOutputPayload, BacktestResultPayload — spec §4 —
  plus IPC channels).
- `python/workshop` CLI (`python -m workshop.cli {info,load}`), `data/`, `indicators/runner.py`, `backtest/`.

Data flow: renderer store → `WorkspaceService` → preload → main `PythonBridge` →
`.venv/bin/python -m workshop.cli …` (array args, no shell, JSON written to a temp file). `PROGRESS x/y` stderr lines
are forwarded to the UI during the first cache build; starting a new request aborts the in-flight one.

**Deviation from the spec's `WorkspaceService`:** `loadMarketData(source, timeframe, options?)` returns
`{ meta, bars }` (bars as `OHLCV[]`, plus loader metadata: totals, truncation, cache hit, window) instead of a bare
`OHLCV[]`, so the status bar can show them.

## Data handling
Details live in `python/README.md`; the essentials:
- **Continuous front month.** Source is a directory of daily Databento `ohlcv-1m` files. Spreads (symbols containing
  `-`) are dropped; per daily file the outright with the **highest total volume** is kept. Prices are **raw, not
  back-adjusted**, so there are price gaps at rolls (`info` lists the roll dates). Series is sorted, de-duplicated, strictly increasing.
- **Degraded days** (per `condition.json`) are kept and flagged: `info` returns their dates/count. (They are not yet
  marked in the UI.)
- **Time.** All data times are true UTC epoch seconds. The chart *displays* intraday times in `America/New_York`
  ("ET", DST-aware) via formatters — data is never shifted. **1D bars are labeled by CME trade date at 00:00 UTC, not
  ET**, so they are rendered in UTC (otherwise they would show the previous day). 4h bins align to the 18:00 ET session
  start; ≤1h bins are clock-aligned UTC.
- **Timeframes** 1m, 5m, 15m, 1h, 4h, 1D. `15s` is disabled: the source is 1-minute.
- **Default load windows** (relative to the dataset's last bar): 1m = 30 days, 5m = 120 days, 15m = 365 days,
  1h/4h/1D = full history. Range presets 30D/90D/1Y/All override. **Custom** is an inclusive start and end date:
  CME trade dates in America/Chicago (the session from 17:00 Chicago the previous evening through 16:00 Chicago
  on that date — the same session the 4h/1D bars use). The loader still receives inclusive UTC epoch seconds
  (`start`/`end`); the picker does the conversion. Dates outside the dataset, an empty range, or an end before
  the start are rejected. The choice and the last custom dates are stored in settings (`rangePreset`,
  `customRange`) and a preset still works afterwards. Everything is capped at 300,000 most-recent bars
  (the status bar says so; a custom window that is cut also says which start date was lost).
- **Cache.** `./cache/` in the repo (gitignored; override with `WORKSHOP_CACHE_DIR`): per-day parquet files
  (keyed by file name+size+mtime), `continuous_1m.parquet`, `resampled/<tf>.parquet`, `index.json` under
  `cache/databento/<hash of source path>/`. The first build of ~1,557 days takes ~6 minutes (8 worker processes; USB
  drive); later loads take ~0.5–1 s. It is incremental — new/changed daily files are re-read. **To clear it, delete
  the directory:** `rm -rf cache` (it is rebuilt on next load). The source drive is never written to.
- **Settings** (theme, last dataset, timeframe, range preset, custom start/end dates, drawer open/width, terminal open/height) are stored by the main process in
  `<userData>/settings.json`, not localStorage.

## Using indicators (Phase 2)

1. **Pick a script.** Click the script pill in the top bar (filename + status dot): the menu lists every
   `indicators/*.py` of the repo plus **Open file… (any .py)**. The choice is remembered across launches, and picking a
   script re-reads its parameters and re-runs it. First launch uses `indicators/ema.py`. Try `demo_all.py`: it shows
   every overlay kind at once (EMA line, fair value gap zones, Asia high/low rays, sweep markers, RSI sub-pane).
2. **Edit it anywhere.** Open the script in any editor — or let an AI agent edit it. On every save (atomic
   temp-file-and-rename saves included) the app notices within ~55 ms, runs the script on the bars currently on the chart
   and redraws the overlays **without moving your zoom/scroll**. Auto-Reload (top bar checkbox, default on) controls
   this; **Run Indicator** or **Cmd/Ctrl+R** runs it on demand (works with Auto-Reload off).
3. **Drawer → Script & Parameters.** Shows the script path, a **parameter panel** generated from the script's `PARAMS`
   (int/float: slider + number field with min/max/step; bool: checkbox; choice: select; text: text field — a ● marks
   values that differ from the default, **Reset to defaults** clears them), and the script's **source**, read-only with
   Python syntax highlighting and line numbers, updating live as the file changes. Parameter edits re-run the
   indicator (debounced 200 ms) and are remembered per script. PARAMS edits in the file show up in the panel too.
4. **Chart legend** (top-left): one row per line and per *group* of zones/levels/markers (e.g. "Bullish FVG ×22") with an
   eye toggle and an opacity slider; purely visual, nothing is re-run.
5. **When the script breaks** (syntax error, exception, bad output, timeout): the pill turns red (**Syntax Error** /
   **Runtime Error**), a toast appears bottom-left with the traceback, the **offending line is highlighted** in the
   drawer's source view, and the last good overlays stay on the chart, dimmed. **Copy Traceback for Agent** copies a
   report (script path, timeframe, dataset, parameters, time, full traceback) for pasting to Claude Code / Cursor. The
   toast and highlight clear on the next successful run.

The script contract (`PARAMS` + `compute(df, params)` → `lines` / `zones` / `horizontal_levels` / `markers`), the PARAMS
spec forms and the example scripts are documented in `indicators/README.md`. Example scripts: `ema.py`, `fvg.py`,
`sessions_sweeps.py`, `rsi.py`, `demo_all.py`.

### Under the hood
The Python runner (`python -m workshop.cli indicator run|describe`, see `indicators/README.md`), the persistent worker,
the watcher and the chart rendering are described below.

**Flow.** `useScriptStore` (renderer) → `WorkspaceService.watchScript / runIndicator / describeScript / pickScript /
readScriptText` → preload → main (`ScriptWatcher` + `IndicatorWorkerClient`) → a **persistent Python worker**
(`.venv/bin/python -m workshop.cli worker`). The default script is `<repo>/indicators/ema.py`; the active script,
Auto-Reload, per-script parameter overrides and the run timeout are stored in `<userData>/settings.json`
(`activeScriptPath`, `autoReload`, `scriptParams`, `indicatorTimeoutSec` = 30). The one-shot
`python -m workshop.cli indicator run|describe` still works (used by tests / scripting).

**Watcher** (chokidar 4, main process). One script at a time (a new watch replaces the old one; closed on quit). The
script's *directory* is watched (depth 0, everything except the target ignored) so atomic saves (temp file + rename,
as VS Code / Cursor / Claude Code do) are caught as `add` and `change`; events are debounced 50 ms and an event for an
unchanged mtime is dropped. Measured save → detected: ~52 ms (10/10 saves, in-place and atomic). The event carries
`mtimeMs` (= when the editor saved), `detectLatencyMs` (measured in main) and a monotonic `detectedAt`.

**Runs** use exactly the bars on the chart: the request pins `timeframe`, `start = first loaded bar`,
`end = last loaded bar`, `maxBars`. Triggers: file change (only if Auto-Reload), Run Indicator button, Cmd/Ctrl+R,
parameter change (debounced 200 ms), new bars (dataset / timeframe / range change), script switch. Only one run is in
flight; triggers that arrive meanwhile are coalesced into **one** more run using the latest state, and a result for
bars/script that changed during the run is discarded. Script errors come back as `meta.error` (traceback) and keep the
last good output; runner failures reject. Data loads use their own one-shot process and are never affected.

**Indicator worker** (`src/main/indicatorWorker.ts` ↔ `python/workshop/indicators/worker.py`). Started lazily (warmed
after the window loads so Python's ~1 s start-up is hidden) and kept alive. Protocol: newline-delimited JSON on
stdin/stdout with request ids (`describe`, `run`, `ping`, `shutdown`), one line back per request, an initial
`{"event":"ready"}`. Results are returned **inline** (one stdout line): measured ≈ 85 ms to serialize 23k points in
Python and a few ms to parse in Node, i.e. no faster alternative worth a temp file. Script `print()` and any other stdout
output (incl. C-level writes / child processes) is redirected to stderr (the protocol uses a private dup of fd 1). The
worker caches the loaded bars per `(source, timeframe, start, end, max_bars, cache-file mtime/size)` — a hit reports
`load_ms: 0`; any rebuild of the parquet cache changes the key. Scripts get a *copy* of the frame, and **every run
recompiles the script from source** (no stale code, no bytecode cache). Output values are rounded to the data's price
precision + 2 guard digits (NQ: 4 decimals).
- **Timeout**: a run that exceeds `indicatorTimeoutSec` (default 30; the clock starts when the worker is ready, so
  Python start-up never counts) → the worker is killed and restarted and the run resolves with an error payload
  `meta.error = "Timed out after 30s: …"` (shown as *Runtime Error*).
- **Crash** (`os._exit`, segfault, OOM): the run resolves with an error payload ("The indicator worker process died
  (exit code 3 / signal SIGSEGV) …" + stderr tail); the worker restarts on the next request. `sys.exit()` inside a
  script is just a script error and does not kill the worker.
- **Superseding**: requests are sent one at a time; of several waiting runs only the newest is kept. A newer run
  arriving while one executes lets the old one finish and **drops its result**; if the old one is still running after
  2 s the worker is killed and restarted so the newest run is not stuck behind it. `describe` requests are never dropped.

**Status pill** (top bar): script filename (click: picker menu, see above) + dot + `Idle` | `Running...` |
`Synced 42ms` | `Syntax Error` | `Runtime Error` (Syntax Error when the traceback's last line is
SyntaxError/IndentationError/TabError). The text is shown at ≥ 1280 px; below that only the dot (tooltip has the rest).
**`Synced N ms` is the round trip**: from the file's mtime (for saves; for other triggers from the click/param
change) until the output was applied in the store — it includes the 50 ms debounce, the worker round trip and the
IPC. The runner's own `meta.total_ms` and the save → detect latency are kept in `useScriptStore().timings`.

**Performance** (warm, 5m default window = 23,584 bars, `npm run smoke`: real watcher → persistent worker → store,
median of 5 atomic saves of a copy of the script): `fvg.py` **248 ms**, `ema.py` **246 ms** save → applied (≈ 55 ms
detect + runner 193 / 30 ms + serialization/IPC ≈ 150 ms for ema's 1 MB of line points; individual saves ranged
186–454 ms). Before the worker (one Python process per run) it was ≈ 3–4 s. First run after start-up or after a
restart still pays ~1 s (imports + bar load). The remaining cost for line-heavy indicators is JSON of 23k point
objects; a columnar wire format would roughly halve it if ever needed.

**Shortcuts.** Cmd/Ctrl+R = Run Indicator (renderer keydown, `preventDefault`). The app menu has no Reload accelerator
(dev only: Cmd/Ctrl+Shift+R and DevTools; none in production). Run Backtest remains a disabled Phase 3 placeholder.

**Deviations from the spec's `WorkspaceService`:** `runIndicator(scriptPath, dataPath, params, window)` takes a 4th
`window` argument (timeframe/start/end/maxBars) so the script runs on the chart's bars; `watchScript`'s callback
receives the change event; `loadMarketData` returns `{meta, bars}`. `IndicatorOutputPayload.meta` has the three spec
fields plus optional runner extras (`load_ms`, `total_ms`, `bar_count`, `timeframe`, `params`, `params_schema`);
`lineStyle` on lines is an optional extension.

**Other deviations from the spec's Phase 2 description:**
- **Latency numbers.** The spec's mock shows "Synced 42ms". Here the status is the honest *round trip* (file mtime →
  output applied in the store); the Python-side part (`meta.total_ms`) and the save → detect latency (~55 ms, debounce
  included) are kept separately in `useScriptStore().timings`. Typical warm values are 120–300 ms for the simple
  examples; `demo_all.py` runs four scripts (~0.3–0.5 s compute, two 23k-point lines) and takes about 0.6–1.4 s end to
  end on a busy machine. The "100 ms" detection target is met (~55 ms); end-to-end below 100 ms is not realistic with a
  Python subprocess, JSON transport and a chart redraw.
- **Script viewer is read-only** (the spec allows an embedded editor *or* a live read-only viewer): editing happens in
  your editor / agent; the viewer is a small built-in Python highlighter (no Monaco).
- **`PARAMS` spec dicts** (`default/min/max/step/choices/label`) and `lineStyle` on lines are additions to the spec's
  contract; plain `PARAMS = {"length": 20}` values keep working.
- **Clipboard** goes through `navigator.clipboard` and falls back to the host (Electron) clipboard, because the web API
  refuses when the window is not focused.
- **Smoke** (`npm run smoke`, four passes: `main`, `indicators`, `persist-set`, `persist-check`) drives the real app,
  prints `SMOKE_*` lines and writes screenshots to `$TMPDIR/backtest-workshop-smoke-{,indicators,error}.png`.

## Overlays on the chart (Phase 2.3)
`ChartView` turns `useScriptStore().lastOutput` into render-ready layers for the bars on screen and reconciles them
on the live chart (`src/renderer/chart/`):

| indicator output | chart object |
|---|---|
| `lines` (pane `"main"`) | `LineSeries` on the main pane |
| `lines` (any other pane name) | `LineSeries` in a sub-pane: one pane per distinct name (first-seen order), ~20% height (stretch 0.25 vs 1), removed when its last line goes away |
| `zones` | `ZoneBoxPrimitive` (v5 `ISeriesPrimitive`, drawn behind the candles) — **one primitive per legend group** holding all its zones |
| `horizontal_levels` | `RayLevelPrimitive` — one per group; solid/dashed/dotted, to the pane's right edge when `endTime` is null, label near the right end, and a colored price pill on the right axis for levels in view |
| `markers` | one `createSeriesMarkers` plugin on the candle series (time-sorted) |

- **Times / timeframes.** `BarIndex` maps real instants onto the loaded bars. Bars are centred on logical index *k*
  (covering *k ± 0.5*); a zone/ray *start* maps to the left edge of the bar containing it and an *end* to the right
  edge of its bar, so a zone keeps covering the same bars on any timeframe. Times outside the loaded range
  extrapolate with the nominal bar length (works off-screen; the box is clipped to the pane). 1D bars use the CME
  trade date. **Lines and markers are snapped to bar times** (lines: last value per bar; points off the loaded bars are
  dropped) — this matters because the chart's time scale is the union of every series' timestamps.
- **Crisp drawing.** Primitives draw in bitmap coordinates (`useBitmapCoordinateSpace`): fills and 1-device-pixel
  borders are integer rects, rays are centred on a device pixel; box edges clipped by the pane get no border; the corner
  label is skipped when the box is too small and sticks to the pane edge when the box starts off-screen.
  (lightweight-charts' `logicalToCoordinate()` returns 0 for non-integer indices, so fractional edges are interpolated
  from the two neighbouring integer indices — `primitives/project.ts`.)
- **Reconcile, don't rebuild.** `OverlayLayers` updates line series by id (data only re-pushed when it changed),
  primitives by group key, and removes stale ones; there is no teardown/flicker on a reload.
- **Viewport.** On an indicator reload the visible logical range is saved, then restored after applying (and once more on
  the next frame if a new pane shifted it); `fitContent()` is never called (`preserveViewport`, unit-tested with a fake
  chart). A deferred restore is cancelled when the chart deliberately recenters (timeframe switch), and the
  old-timeframe line data is emptied *before* the candles change timeframe (otherwise the doubled time scale
  put the new range in the empty area right of the data — found by the smoke viewport assertions).
- **Legend** (top-left, translucent, collapsible): rows per line and per *group* of zones/levels/markers, grouped by
  label prefix (`Bullish FVG`, `Asia High 2024-03-12` → `Asia High`) with counts, an eye toggle and an opacity slider.
  Purely renderer-side restyling (series options / primitive style / marker colors): Python is not involved. State is
  keyed by layer id/group label, so it survives reloads of the same indicator.
- **Errors.** A failing run shows a non-blocking toast bottom-left (headline, scrollable traceback, **Copy Traceback for
  Agent** — clipboard text has script path, timeframe, dataset, parameters, time and the traceback — and dismiss). It
  clears by itself on the next successful run. **The last good overlays stay on the chart, dimmed to 45%** while the
  script is broken, so the chart never blanks out mid-edit.
- Smoke (`npm run smoke`) checks all of this on the real chart: sub-pane lines (rsi), levels + markers (sessions),
  zones actually painted (fvg), the viewport after every timeframe switch and after a save, and the break → toast →
  fix → toast-cleared cycle.

## Backtesting (Phase 3)

Strategies live in `strategies/*.py` and run on [Backtesting.py](https://kernc.github.io/backtesting.py/) 0.6.6
(pinned in `python/pyproject.toml`). The contract, config file and examples (`ema_cross`, `fvg_retest`,
`session_sweep`) are in [`strategies/README.md`](strategies/README.md).

```
.venv/bin/python -m workshop.cli backtest run --config backtest_config.json
```

### Using it in the app (pick, run, inspect, edit)
1. **Pick a strategy.** Drawer → tab **Backtest Results** → sub-tab **Strategy & Params**: the picker lists
   `strategies/*.py`; **Open…** takes any `.py`. The choice and each strategy's parameter overrides are persisted
   (`settings.activeStrategyPath`, `settings.strategyParams`). The params panel is generated from the strategy's `PARAMS`
   exactly like the indicator one; editing a value re-runs (debounced) when **Auto-Reload** is on.
2. **Run.** **Run Backtest** (top bar or the drawer) or **Cmd/Ctrl+Enter**. It runs on exactly the bars on the chart
   (same timeframe / window, including a custom start and end date) through the persistent worker. The run-info
   row shows those Chicago dates when the window was custom. The status pill reads `Idle`, `Running…`, `Done 195ms` or
   `Error`. Tab B opens by itself after a manual run. The chart viewport never moves (no `fitContent`, same viewport
   preservation as indicators).
3. **Inspect.**
   - *Chart*: one **Backtest Trades** group in the floating legend (eye + opacity). Entry arrows (LONG ▲ below the bar,
     SHORT ▼ above) and exit squares go through the same marker set as indicator markers (merged and time-sorted); a
     dashed entry → exit connector is coloured by P/L; optional translucent **SL/TP risk-reward boxes** span entry → exit.
     Win/loss colours and the box toggle are in the drawer ("On chart") and persisted in the settings
     (`tradeWinColor`, `tradeLossColor`, `showTradeBoxes`). Trades are snapped to the active timeframe, so they stay
     correct after a timeframe switch (the result still belongs to the timeframe it ran on; re-run to refresh).
   - *Cards*: Net PnL, Win Rate, Profit Factor, Max Drawdown, Total Trades, plus avg trade, expectancy, Sharpe, exposure,
     commissions, slippage … and a run-info block (strategy + params, timeframe/window/bars, contracts, commission,
     slippage, runtime). Equity curve with the running drawdown shaded.
   - *Trade log*: sortable (click a header), sticky header, virtualised (only visible rows are in the DOM), coloured P&L,
     tags. **Click a row** (or press **↑/↓**): the chart scrolls smoothly so the trade is centred **keeping the current
     zoom** and the trade is highlighted (outline + labelled markers, details under the table).
4. **Edit loop.** The strategy file is watched (independently of the indicator script). Saving it re-runs the backtest
   after a short debounce when Auto-Reload is on, with the viewport unchanged. A syntax/runtime error shows the toast
   (**Copy Traceback for Agent**), a banner in the results and the failing line highlighted in the source view, while the
   last good trades stay on the chart dimmed.

The host API is `WorkspaceService.runBacktest(configPath)` (config file) and `runBacktestConfig(config)` (built from the
current state); `listScripts('strategies')`, `pickScript('strategies')` and `watchScript(path, cb, 'strategy')` back the
picker and the live loop. `useBacktestStore` holds status, result, selection and settings.

- **License note.** Backtesting.py is **AGPL-3.0**. This project only imports it as a library inside a local desktop app;
  if you distribute or host a modified combination, check the AGPL obligations. We never call `bt.plot()` and never
  import bokeh plotting (a stub module replaces `backtesting._plotting`, which also saves ~4 s of import time).
- **Economics (NQ, USD)**: $50,000 capital, 1 contract, $4.50 per contract round turn, 1 tick (0.25 pt) slippage per
  side, $20/point. The engine runs Backtesting.py in index points with a huge cash balance (sizing in whole contracts
  is never margin-limited) and computes USD itself; equity is marked to market per bar close.
- **Rolls**: prices are raw (unadjusted), so a contract roll is a price gap, not a trade. Open positions are
  force-closed on the last bar before a roll (`exit_reason: "roll"`, repriced to that bar's close) and the strategy is
  skipped on that bar. Roll dates come from the dataset's front-month info; override with `roll_times`, disable with
  `force_close_on_roll: false`.
- **Errors** (bad strategy, exception, timeout, worker crash) resolve with `meta.error` (traceback) and an empty result;
  `backtestTimeoutSec` (settings, default 120) bounds a run.

### Deviations / notes
- The drawer defaults to 384 px (was a fixed 320, then a fixed 384) so the trade log fits. Drag the divider to change it;
  the width is remembered. It keeps that width on both tabs, so switching tabs does not resize the chart.
- A save during a run queues exactly one more run (the newest state wins); a button press during a run is ignored.
- Changing the timeframe does not re-run the backtest automatically (it can be heavy); the old trades are re-snapped.
- Only the first drawer tab keeps the original "Script & Parameters" naming; the second tab hosts Results and the strategy's
  own params/source as a sub-tab (the spec's Tab B only lists results, run info and the log).
- The equity chart is a second lightweight-charts instance; `fitContent()` is used only there, never on the main chart.
