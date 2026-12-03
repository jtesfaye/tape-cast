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
