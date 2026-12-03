Step 4 of 4: hardening + tests for Phase 1.
1. Vitest unit tests: ElectronWorkspaceService adapter (mock bridge; compact array -> OHLCV, error mapping), Zustand stores (timeframe/theme/settings persistence calls), ET time formatter (DST boundaries 2024-03-10 and 2024-11-03), and the "keep center time on timeframe switch" helper.
2. A test that fails if any renderer file other than the adapter references window.electron / the preload bridge global.
3. Make npm run typecheck, npm run build, npm test, npm run test:py, npm run smoke all pass. Fix flakiness.
4. README.md: setup (venv, pip install -e python, npm install), run (npm run dev), smoke, data handling (continuous front-month by daily max volume, raw/unadjusted, degraded days flagged, ET display, default load windows, cache location + how to clear), Phase 2/3 extension points (indicator runner: PARAMS + compute(df, params) -> overlays per spec 4.1).
Commit: "Phase 1.4: tests, smoke, docs". Report the final result of every command.
