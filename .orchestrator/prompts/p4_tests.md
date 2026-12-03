Step 4 of 4: hardening + tests for Phase 1.
1. Vitest unit tests: ElectronWorkspaceService adapter (mock bridge; compact array -> OHLCV, error mapping), Zustand stores (timeframe/theme/settings persistence calls), ET time formatter (DST boundaries 2024-03-10 and 2024-11-03), and the "keep center time on timeframe switch" helper.
2. A test that fails if any renderer file other than the adapter references window.electron / the preload bridge global.
3. Make npm run typecheck, npm run build, npm test, npm run test:py, npm run smoke all pass. Fix flakiness.
4. README.md: setup (venv, pip install -e python, npm install), run (npm run dev), smoke, data handling (continuous front-month by daily max volume, raw/unadjusted, degraded days flagged, ET display, default load windows, cache location + how to clear), Phase 2/3 extension points (indicator runner: PARAMS + compute(df, params) -> overlays per spec 4.1).
Commit: "Phase 1.4: tests, smoke, docs". Report the final result of every command.

Additional issues from my review of the p3 smoke screenshot (.orchestrator/logs/smoke-p3.png):
5. At a 1024px-wide window the top bar overflows: the "Toggle Panels" button is cut off at the right edge. Make the 48px bar fit at >=1024px (compact labels/icons, let the middle shrink, no wrapping), and re-check the screenshot yourself.
6. Persistence is unverified. Extend smoke mode (or add a second smoke pass) to prove the settings round-trip: pass 1 sets theme=light and timeframe=15m via the normal store/service path and quits; pass 2 relaunches with the same smoke userData folder and prints `SMOKE_PERSIST_OK theme=light tf=15m` if both were restored (else SMOKE_FAIL). Then reset the smoke userData. `npm run smoke` must run both passes.
7. In the README, record that loadMarketData returns {meta, bars} (a deviation from spec's OHLCV[]) and that 1D bars are labeled by CME trade date (UTC 00:00), not ET.
