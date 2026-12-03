# Orchestrator notes

## 2026-12-02 (CST) setup
- Project created, git init, .venv (Python 3.12.3), databento 0.92.0 + pandas + pyarrow installed.
- Phase 1 Claude Code runs NOT started: docs/SPEC.md missing (subagent could not read spec attachment). Waiting for spec.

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
