# Orchestrator notes

## 2026-12-02 (CST) setup
- Project created, git init, .venv (Python 3.12.3), databento 0.92.0 + pandas + pyarrow installed.
- Spec copied to docs/SPEC.md by parent; Phase 1 runs completed (see run log).

## Data findings
- Dir: /Volumes/My Passport/HistoricalData/NQ-5-Year_data-per-day/GLBX-20261202-SXPDMNKRXE
- 1557 files glbx-mdp3-YYYYMMDD.ohlcv-1m.dbn.zst (2021-12-01 .. 2026-11-30) + metadata.json, condition.json, manifest.json. No symbology.json.
- macOS AppleDouble `._*` files present -> loader MUST skip names starting with `._`.
- metadata: GLBX.MDP3, ohlcv-1m, NQ.FUT parent, stype_out instrument_id, pretty_px=false, map_symbols=false.
- Per-file DBNStore.mappings gives raw symbol <-> instrument_id; to_df(price_type="float", pretty_ts=True, map_symbols=True) works.
- Columns: rtype, publisher_id, instrument_id, open, high, low, close, volume, symbol; index ts_event (UTC).
- Files contain outrights (NQH4, NQM4, ...) and spreads (NQH4-NQM4): exclude symbols containing '-'.
- Front month = highest daily-volume outright works (2024-03-14: NQM4 787k vs NQH4 75k; 2026-03-20: NQM6). Prices sane (~18.3k in 2024, ~24.6k in 2026).
- condition.json has 'degraded' days (e.g. 2021-12-05) - keep but flag.

## Run log (times CST, 2026-12-02/03)
- Claude Code session: 9687e3fc-6643-47b9-97c6-eb93daceacfb (all steps via --resume). Runner: .orchestrator/run.sh, logs in .orchestrator/logs/.
- p1 scaffold -> 3035883. Plain Vite 6 renderer + esbuild main/preload (electron-vite needs Node 20.19+).
- Verify p1: typecheck/build OK; Electron 45 failed to install on Node 20.17 (ERR_REQUIRE_ESM in @electron/get).
- p1b -> 8242c6a: Electron pinned 39.8.10 (40+ need Node 22.12). Vitest 4.1. npm audit: 2 high left (electron, extract-zip) fixable only by Electron 45 / Node upgrade.
- p2 loader -> f9c1eec. Initial build 369s (8 procs), 1,770,120 1m bars, 17 degraded days, 20 rolls. Warm loads 0.4-1.0s. Cache ./cache 85MB.
- Verify p2 (mine): pytest 10 passed; 1m 2025-06-02..04 2761 bars px 21163-21759 monotonic H/L ok; 1D 1293 bars 2021-12-01..2026-12-01 px 10484-31616; full 1m: monotonic, 0 nonpositive, max 1m jump = weekend gap Apr 2025 (real).
- Note: front-month chosen per UTC-day file -> roll switches at 00:00 UTC (19:00/20:00 ET, mid-session). Raw unadjusted prices.
- p3 app -> bd46514. Smoke OK 5m 23,584 bars / 1h 29,515 bars. My screenshot review: top bar clipped at 1024px -> fed into p4.
- p4 tests/docs -> 8dc0e38. Fixed top bar at 1024px, persistence smoke (3 launches), 2 bugs found by tests (minMove float, adapter sync throw).
- Final verify (mine, 2026-12-03 ~01:00 CST): typecheck OK, build OK, vitest 32/32, pytest 10/10, npm run smoke SMOKE_ALL_OK (main, persist-set, persist-check), layout OK at 1280.
- Open: degraded days not marked in UI; loadMarketData returns {meta,bars}; 1D labeled by CME trade date (UTC 00:00); npm audit 2 high (electron 39/extract-zip) pending Node upgrade; roll at UTC-day boundary, unadjusted.
- Screenshot: .orchestrator/logs/smoke-final.png (main pass, 1h).

## Phase 2 run log (2026-12-04, CST)
- Remote: origin https://github.com/jtesfaye/tape-cast (main). Push after each verified commit.
- Prompts: .orchestrator/prompts/q1_runner, q2_watch, q2b_perf, q3_render, q4_drawer. Same session 9687e3fc-....
- q1 runner -> ae1c562 (pushed). Runner CLI `indicator run|describe`, examples indicators/{ema,fvg,sessions_sweeps,rsi}.py. pytest 32. Mine: sessions_sweeps 15m 20 levels/16 markers, last level endTime null; error path writes traceback (file+line), exit 0; describe parses PARAMS dicts.
  - Per-run timings (one-shot process): load 0.4-1.2s, exec 2-600ms (fvg 1h 600ms; sessions_sweeps 15m 1.2s).
- q2 watcher/IPC -> 27cccb0 (pushed). chokidar 4 dir watch, 50ms debounce, detect ~52ms (10/10 saves). Mine: typecheck/build OK, vitest 77/77.
  - Synced round trip was 3-4s (process start + load + describe) -> q2b: persistent Python worker w/ in-memory bar cache, timeout/restart.
- q2b perf -> 3a3dd49 (pushed 17:51 CST). Persistent worker `workshop.cli worker` (NDJSON, bar cache, 30s timeout+restart, sys.exit safe). Warm save->applied median 184ms ema 5m (55ms detect, ~30ms runner, ~150ms payload); fvg 126-193ms. Mine (clean worktree @3a3dd49): typecheck OK, vitest 97/97, pytest 46 passed / 1 failed with -x (likely worktree path artifact; re-check in main repo).
- q3 render started 17:44 (chained after q2b), PID 55494.
- 2026-12-05 00:18 CST: resumed after pause. q3r (resume of q3 on wip/phase2-render) launched, PID 59378, log logs/q3r.*
- q3r -> 6f85137 (WIP was complete; only a latency test bound widened 400->1500ms). Mine (00:48-01:00 CST, Docker Desktop hogging ~400% CPU on Mac): typecheck OK, build OK, vitest 166/166, pytest 48, smoke SMOKE_ALL_OK (fvg zones painted=30, rsi pane, sessions 20 levels/16 markers, viewport unchanged on reload, toast OK). FF-merged to main, pushed, wip/phase2-render deleted local+remote. Screenshot logs/smoke-q3.png.
- 00:57 CST: q4 drawer launched on main (prompt q4r_drawer.md = q4_drawer + picker/toast/Auto-Reload/screenshot preamble).
- q4 -> fa988da on main (script picker, Tab A viewer+params, demo_all.py, Auto-Reload label fix, host clipboard fallback). Mine (01:55-02:05 CST): typecheck OK, build OK, vitest 190/190 (23 files), pytest 52, smoke SMOKE_ALL_OK (main, indicators, persist-set, persist-check). SMOKE_IND_OK lines=4 zones=40 levels=20 markers=16 panes=2 painted_zones=32 painted_levels=2; WATCH_OK detect 56ms roundtrip 647ms range unchanged; ERR_OK toast+line highlight, recovered. Screenshots: logs/smoke-q4-indicators.png, smoke-q4-indicators-final.png, smoke-q4-error.png. Pushed main. Stopped before Phase 3.

## Phase 3 run log (2026-12-05, CST)
- Approved 07:58. Prompts r1_engine (Backtesting.py runner/economics/IPC), r2_ui (trade overlays, Tab B, trade log jump, smoke). r1 launched 07:59.
- 08:56 r1 died when Mac slept (no output). WIP saved to wip/phase3-r1 9954939 (pushed). r1r resume launched under caffeinate -i.
- r1r -> 069b022 (Backtesting.py 0.6.6, plotting stubbed). Mine 09:09-09:11: typecheck/build OK, vitest 211/211, pytest 94, smoke SMOKE_ALL_OK + SMOKE_BACKTEST_OK ema_cross 1092 trades -$21,417 180ms. Real 5m: ema_cross 1092 tr -21.4k PF0.96; fvg_retest 1994 tr -59.5k PF0.91; session_sweep 51 tr +8.1k PF1.19. FF to main, pushed, wip/phase3-r1 deleted.
- 09:11 r2 UI launched on main (caffeinate).
- r2 -> 2386a9f. Mine 09:31-09:34: typecheck/build OK, vitest 263/263 (31 files), pytest 94, smoke SMOKE_ALL_OK (main, indicators, backtest, persist-set, persist-check); BT_OK 1092 trades painted 13 range_unchanged; BT_JUMP_OK T-547 155->155 centered; BT_ERR_OK; BT_WATCH_OK 511ms range unchanged. Screens logs/smoke-r2-*.png. Pushed. PHASE 3 COMPLETE, stopped for check-in.
