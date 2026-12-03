# Backtest Workshop

Desktop workstation for turning discretionary price-action ideas into Python indicators/backtests. See `docs/SPEC.md`.

## Stack
Electron 39.8.10 (pinned) · React 19 · TypeScript (strict) · Tailwind v4 (`@tailwindcss/vite`) · Zustand · lightweight-charts 5 · Vite 6 · Vitest 4.
Python 3.12 package `workshop` (databento, pandas, pyarrow) for data loading, indicators and backtests.

Node 20.17 is required/pinned: Vite 6 and `@vitejs/plugin-react` 4 are used because newer majors need Node >= 20.19/22.
**Electron is pinned to 39.x**: Electron 40+ depends on `@electron/get` 5 (ESM-only, Node >= 22.12), whose installer fails on Node 20.17. 39.x uses `@electron/get` 2 (CJS) and installs fine.

### Known `npm audit` findings (not fixable under Node 20.17)
- `electron` (high, advisories fixed only in Electron >= 43/45): needs a Node >= 22.12 toolchain to install. Mitigated by contextIsolation, sandbox, no nodeIntegration, and no webviews/popups/remote content. Revisit when Node is upgraded.
- `extract-zip` (high): a dependency of `electron`'s installer only (runs at install time on Electron's own download); same resolution.
- Vitest was upgraded to 4.1.12 (supports Node 20) which cleared the vitest/tinypool findings.
**Build setup:** plain Vite (renderer only) + esbuild (bundled with Vite) for main/preload, driven by `scripts/build.mjs` and `scripts/dev.mjs`. `electron-vite` was skipped because every version that supports Vite 6 declares Node >= 20.19.

## Layout
- `src/main` Electron main (IPC handlers; data/indicator/backtest handlers are stubs for now)
- `src/preload` contextBridge API (`window.workshopBridge`), contextIsolation on, nodeIntegration off, sandboxed
- `src/renderer` React app; talks only to `services/WorkspaceService` (adapter: `ElectronWorkspaceService`)
- `src/shared` types shared by all (OHLCV, Timeframe, IndicatorOutputPayload, BacktestResultPayload, IPC channels)
- `python/workshop` `cli.py`, `data/`, `indicators/runner.py`, `backtest/`; tests in `python/tests`

## Data flow
Renderer (Zustand store) → `WorkspaceService` → `ElectronWorkspaceService` → preload `window.workshopBridge` → main
`PythonBridge` → `.venv/bin/python -m workshop.cli {info,load}` (array args, no shell; output via a temp JSON file;
`PROGRESS x/y` stderr lines are forwarded as events; a new request aborts the in-flight one). Settings (theme, dataset,
timeframe, range preset, drawer) are stored by main in `userData/settings.json`. Data times are UTC epoch seconds; the
chart only *displays* them in America/New_York (1D bars are CME trade dates shown in UTC). `loadMarketData` returns
`{meta, bars}` rather than a bare `OHLCV[]`.

`npm run smoke` builds, launches the app with `WORKSHOP_SMOKE=1` (isolated userData), loads NQ at 5m then 1h through the
normal path, prints `SMOKE_OK ...` lines, writes `$TMPDIR/backtest-workshop-smoke.png` and exits 0/1.

## Commands
```
npm install
.venv/bin/pip install -e python
npm run dev         # Vite dev server + Electron
npm run build       # dist/main, dist/preload, dist/renderer
npm run typecheck
npm test            # vitest
npm run test:py     # pytest
.venv/bin/python -m workshop.cli info
```

## Status
Phase 1.1 scaffold: app shell only (48px top bar, chart area placeholder, 320px collapsible drawer with two empty tabs).
