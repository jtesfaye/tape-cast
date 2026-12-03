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

## Phase 2 / 3 extension points
- **Indicator runner** — `python/workshop/indicators/runner.py` (stub). Planned contract: import the user's script
  from disk, read its module-level `PARAMS` dict (defaults, merged with UI overrides), call
  `compute(df, params) -> overlays` where `df` is the normalized frame (`time, open, high, low, close, volume`), and write
  `indicator_output.json` per SPEC §4.1: `meta {script_name, execution_ms, error}` and
  `overlays {lines, zones, horizontal_levels, markers}`. Tracebacks go into `meta.error`. Types are already in
  `src/shared/types.ts` (`IndicatorOutputPayload`). On the TypeScript side implement `WorkspaceService.runIndicator` /
  `watchScript` (chokidar in main, new IPC channels in `src/shared/ipc.ts`), add `python -m workshop.cli run-indicator`,
  then the `ZoneBoxPrimitive`/`RayLevelPrimitive` chart primitives. Never call `fitContent()` on reload (spec §5).
- **Backtest** — `python/workshop/backtest/` (stub, Backtesting.py) producing `backtest_output.json` per SPEC §4.2
  (`BacktestResultPayload`); wire `WorkspaceService.runBacktest`, the Backtest Results drawer tab and trade overlays.
- The top bar's script pill, Auto-Reload, Run Indicator and Run Backtest controls are disabled placeholders.
