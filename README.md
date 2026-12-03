# Backtest Workshop

Desktop workstation for turning discretionary price-action ideas into Python indicators/backtests. See `docs/SPEC.md`.

## Stack
Electron 45 · React 19 · TypeScript (strict) · Tailwind v4 (`@tailwindcss/vite`) · Zustand · lightweight-charts 5 · Vite 6 · Vitest 3.
Python 3.12 package `workshop` (databento, pandas, pyarrow) for data loading, indicators and backtests.

Node 20.17 is required/pinned: Vite 6, `@vitejs/plugin-react` 4 and Vitest 3 are used because newer majors need Node >= 20.19/22.
**Build setup:** plain Vite (renderer only) + esbuild (bundled with Vite) for main/preload, driven by `scripts/build.mjs` and `scripts/dev.mjs`. `electron-vite` was skipped because every version that supports Vite 6 declares Node >= 20.19.

## Layout
- `src/main` Electron main (IPC handlers; data/indicator/backtest handlers are stubs for now)
- `src/preload` contextBridge API (`window.workshopBridge`), contextIsolation on, nodeIntegration off, sandboxed
- `src/renderer` React app; talks only to `services/WorkspaceService` (adapter: `ElectronWorkspaceService`)
- `src/shared` types shared by all (OHLCV, Timeframe, IndicatorOutputPayload, BacktestResultPayload, IPC channels)
- `python/workshop` `cli.py`, `data/`, `indicators/runner.py`, `backtest/`; tests in `python/tests`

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
