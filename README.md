# Backtest Workshop

Desktop workstation for turning discretionary price-action ideas into Python indicators and backtests
(see `docs/SPEC.md`). **Phase 1 (this repo state):** Electron + React shell, local NQ data loader with a parquet
cache, and a lightweight-charts candlestick chart with timeframe switching. Indicators (Phase 2) and backtests
(Phase 3) are not implemented yet.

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
npm install
```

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
Builds, then launches the app three times with `WORKSHOP_SMOKE=1` (each with a 90 s timeout, isolated `userData`):
1. **main** – loads the default dataset at 5m then 1h through the normal renderer → service → Python path, checks the
   48px top bar isn't clipped/wrapped, prints `SMOKE_OK bars=… first=… last=… tf=…` and `SMOKE_LAYOUT_OK`, writes
   `$TMPDIR/backtest-workshop-smoke.png`.
2. **persist-set** – sets theme=light and timeframe=15m through the store.
3. **persist-check** – a fresh process with the same `userData` prints `SMOKE_PERSIST_OK theme=light tf=15m`.

The smoke `userData` folder is reset before and after. `npm run smoke -- --size=1024x720` exercises a narrow window.

## Architecture
- `src/main` Electron main: settings (`userData/settings.json`), dialogs, `PythonBridge`.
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
  1h/4h/1D = full history. Range presets 30D/90D/1Y/All override; everything is capped at 300,000 most-recent bars
  (the status bar says so).
- **Cache.** `./cache/` in the repo (gitignored; override with `WORKSHOP_CACHE_DIR`): per-day parquet files
  (keyed by file name+size+mtime), `continuous_1m.parquet`, `resampled/<tf>.parquet`, `index.json` under
  `cache/databento/<hash of source path>/`. The first build of ~1,557 days takes ~6 minutes (8 worker processes; USB
  drive); later loads take ~0.5–1 s. It is incremental — new/changed daily files are re-read. **To clear it, delete
  the directory:** `rm -rf cache` (it is rebuilt on next load). The source drive is never written to.
- **Settings** (theme, last dataset, timeframe, range preset, drawer state) are stored by the main process in
  `<userData>/settings.json`, not localStorage.

## Indicator scripts (Phase 2)
Implemented so far: the Python runner (`python -m workshop.cli indicator run|describe`, see `indicators/README.md`),
example scripts in `indicators/`, and the app wiring below. **Not yet:** drawing the overlays on the chart and the
parameter/script UI in the drawer (next steps).

**Flow.** `useScriptStore` (renderer) → `WorkspaceService.watchScript / runIndicator / describeScript / pickScript /
readScriptText` → preload → main (`ScriptWatcher` + `PythonBridge`) → `.venv/bin/python -m workshop.cli indicator …`.
The default script is `<repo>/indicators/ema.py`; the active script, Auto-Reload and per-script parameter overrides
are stored in `<userData>/settings.json` (`activeScriptPath`, `autoReload`, `scriptParams`).

**Watcher** (chokidar 4, main process). One script at a time (a new watch replaces the old one; closed on quit). The
script's *directory* is watched (depth 0, everything except the target ignored) so atomic saves (temp file + rename,
as VS Code / Cursor / Claude Code do) are caught as `add` and `change`; events are debounced 50 ms and an event for an
unchanged mtime is dropped. Measured save → detected: ~52 ms (10/10 saves, in-place and atomic). The event carries
`mtimeMs` (= when the editor saved), `detectLatencyMs` (measured in main) and a monotonic `detectedAt`.

**Runs** use exactly the bars on the chart: the request pins `timeframe`, `start = first loaded bar`,
`end = last loaded bar`, `maxBars`. Triggers: file change (only if Auto-Reload), Run Indicator button, Cmd/Ctrl+R,
parameter change (debounced 200 ms), new bars (dataset / timeframe / range change), script switch. Only one run is in
flight; triggers that arrive meanwhile are coalesced into **one** more run using the latest state, and a result for
bars/script that changed during the run is discarded. In main a new indicator run also kills the previous Python
process (separate slot: it never aborts data loads). Script errors come back as `meta.error` (traceback) and keep the
last good output; runner failures reject.

**Status pill** (top bar): script filename (click to pick another `.py`) + dot + `Idle` | `Running...` |
`Synced 42ms` | `Syntax Error` | `Runtime Error` (Syntax Error when the traceback's last line is
SyntaxError/IndentationError/TabError). The text is shown at ≥ 1280 px; below that only the dot (tooltip has the rest).
**`Synced N ms` is the round trip**: from the file's mtime (for saves; for other triggers from the click/param
change) until the output was applied in the store — it includes the 50 ms debounce, Python start-up (~0.4 s for
pandas) and data load. The runner's own `meta.total_ms` (excludes process start) and the save → detect latency are kept
in `useScriptStore().timings`.

**Shortcuts.** Cmd/Ctrl+R = Run Indicator (renderer keydown, `preventDefault`). The app menu has no Reload accelerator
(dev only: Cmd/Ctrl+Shift+R and DevTools; none in production). Run Backtest remains a disabled Phase 3 placeholder.

**Deviations from the spec's `WorkspaceService`:** `runIndicator(scriptPath, dataPath, params, window)` takes a 4th
`window` argument (timeframe/start/end/maxBars) so the script runs on the chart's bars; `watchScript`'s callback
receives the change event; `loadMarketData` returns `{meta, bars}`. `IndicatorOutputPayload.meta` has the three spec
fields plus optional runner extras (`load_ms`, `total_ms`, `bar_count`, `timeframe`, `params`, `params_schema`);
`lineStyle` on lines is an optional extension.

## Phase 2.3 / 3 extension points
- **Chart overlays** — implement `ZoneBoxPrimitive` / `RayLevelPrimitive` and the line/marker mappers against
  `useScriptStore().lastOutput`; never call `fitContent()` on reload (spec §5).
- **Backtest** — `python/workshop/backtest/` (stub, Backtesting.py) producing `backtest_output.json` per SPEC §4.2
  (`BacktestResultPayload`); wire `WorkspaceService.runBacktest`, the Backtest Results drawer tab and trade overlays.
