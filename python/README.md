# workshop (Python)

Install: `.venv/bin/pip install -e python`. Tests: `npm run test:py`.

## Data loading (`workshop.data`)

```
python -m workshop.cli info --source <dir-or-file> [--out info.json]
python -m workshop.cli load --source <dir-or-file> --timeframe 5m [--start ISO|epoch] [--end ...] \
                            [--max-bars 300000] --out bars.json
```
`load` writes `{"meta": {...}, "bars": [[time,o,h,l,c,v], ...]}` (time = UTC epoch seconds) and prints a one-line JSON
status. Errors: traceback on stderr, exit code 1. Initial cache build prints `PROGRESS <done>/<total>` on stderr.

### Databento source (directory of `glbx-mdp3-YYYYMMDD.ohlcv-1m.dbn.zst`)
- Source is **read-only**; `._*` AppleDouble files are skipped.
- Per file: spreads (symbol contains `-`) and non-positive prices are dropped; the outright with the highest total
  volume **in that file (UTC day)** is kept → continuous front-month. Prices are **raw, not back-adjusted**, so
  there are gaps at rolls (`info.roll_dates` = `[date, from_symbol, to_symbol]`). Stitched series is sorted,
  de-duplicated (later file wins), strictly increasing.
- `condition.json` "degraded" days are kept; listed in `info.degraded_dates`.
- Frame columns: `time, open, high, low, close, volume, symbol`.

### Cache (`./cache/`, gitignored; override with `WORKSHOP_CACHE_DIR`)
`databento/<hash of source path>/` holds `days/YYYYMMDD.parquet` (keyed by file name+size+mtime, built incrementally,
in parallel — `WORKSHOP_WORKERS` overrides the default of min(8, cpus)), `continuous_1m.parquet` (rebuilt only when the
day set changes), `resampled/<tf>.parquet`, and `index.json`. Initial build of 1557 days took ~6 min (8 workers, USB
drive); warm loads take ~0.5–1.2 s (mostly stat-ing the source files to validate the cache).

### Resampling (`1m 5m 15m 1h 4h 1D`)
open=first, high=max, low=min, close=last, volume=sum, empty bins dropped; bar time = bin start.
- ≤1h: clock-aligned (UTC).
- 4h: aligned to the CME session start 18:00 America/New_York (18, 22, 02, 06, 10, 14 NY time).
- 1D: CME trading day starting 18:00 America/New_York, labeled by the trade date (the date the session ends; Sunday
  18:00 → Monday); `time` = that date 00:00 UTC.
- `15s` is rejected: "source data is 1-minute; 15s unavailable".

Default windows (relative to the dataset's last bar) when `--start` is absent: 1m 30 days, 5m 120 days, 15m 365 days,
1h/4h/1D full history. `--max-bars` keeps the most recent bars and sets `meta.truncated`.

### Generic `.parquet` / `.csv`
Needs a time column (`time|timestamp|datetime|date|ts_event|ts`, or a datetime index) + open/high/low/close
(volume optional). Epoch s/ms/µs/ns and ISO strings are auto-detected; naive times are UTC. Not cached (loaded in
memory per call); assumed to be ≥1-minute bars.

### Note on rolls
By volume, the NQ H4→M4 roll occurred on 2024-03-11 (not on the 13th–15th), so the integration test loads
2024-03-08 and 03-11 as well.
