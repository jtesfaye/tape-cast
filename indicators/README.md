# Indicator scripts

Each `.py` file here is a user-facing indicator. The app (Phase 2) watches the active script, runs it against the
bars on the chart and draws the result. Scripts can be edited by hand or by an AI agent; every run imports the file
fresh.

```
.venv/bin/python -m workshop.cli indicator describe --script indicators/ema.py --out /tmp/ema_params.json
.venv/bin/python -m workshop.cli indicator run --script indicators/ema.py \
    --source "<dataset dir or .parquet/.csv>" --timeframe 5m [--start ISO|epoch] [--end ISO|epoch] [--max-bars N] \
    [--params-json '{"length": 50}' | --params-file params.json] --out indicator_output.json
```
`run` loads **exactly the bars `workshop.cli load` returns** for the same source / timeframe / start / end / max-bars
(default windows included), so overlays line up with the chart.

## The contract

```python
PARAMS = {                      # optional; module-level dict
    "length": 20,               # plain value -> type inferred (int/float/bool/str)
    "mult": {"default": 2.0, "min": 0.5, "max": 5, "step": 0.25, "label": "Multiplier"},
    "session": {"default": "london", "choices": ["asia", "london", "ny"]},
}

def compute(df, params):        # required
    ...
    return {"lines": [...], "zones": [...], "horizontal_levels": [...], "markers": [...]}   # all keys optional
```

* **`df`**: pandas DataFrame, UTC `DatetimeIndex`, columns `open high low close volume` and integer `time`
  (epoch seconds). Prices are raw (unadjusted); futures roll gaps are present.
* **`params`**: dict of effective values (defaults merged with UI overrides, coerced to the declared type; unknown
  names, wrong types and out-of-range values are errors).
* **PARAMS specs**: `default` (required), `type` (`int|float|bool|str|choice`, inferred; `choice` when `choices` is
  given), `min`, `max`, `step`, `choices`, `label`. `describe` reports every param with all of these keys.
* **Times** in the output: integer epoch **seconds**, or `pd.Timestamp`/`datetime` (naive = UTC). Milliseconds are rejected.
* NaN/inf are dropped from line data and rejected elsewhere (the JSON is strict). `print()` output goes to stderr.

### Overlays (SPEC 4.1)

| key | item fields (defaults in brackets) |
|---|---|
| `lines` | `id`, `name`, `color`, `lineWidth` 1-4 (2), `pane` ("main"), `data` = `pd.Series` (DatetimeIndex or epoch-seconds index) or list of `{time, value}` / `(time, value)`. Optional extension: `lineStyle` solid/dashed/dotted. Non-main panes (e.g. "rsi") get their own sub-pane. |
| `zones` | `id`, `label`, `startTime`, `endTime`, `topPrice`, `bottomPrice`, `fillColor`, `borderColor` |
| `horizontal_levels` | `id`, `label`, `price`, `startTime`, `endTime` (`None` = extend to the right edge), `color`, `lineStyle` (solid/dashed/dotted) |
| `markers` | `time`, `position` aboveBar/belowBar/inBar, `shape` arrowUp/arrowDown/circle/square, `color`, `text` |

Colors: `#rrggbb[aa]`, `rgb()/rgba()`, `hsl()` or a CSS color name.

### Output file

`params_schema` is the same list `describe` returns (empty if the script could not be imported), so the app learns a script's parameters from any run.

`indicator_output.json`: `{"meta": {script_name, execution_ms, error, load_ms, total_ms, bar_count, timeframe, params, params_schema},
"overlays": {lines, zones, horizontal_levels, markers}}`. On any script problem (syntax error, exception, bad
return value, bad params) `meta.error` holds the full traceback (your file and line are in it), the overlays are empty
and the process still exits 0. Only runner failures (bad CLI args, missing script/dataset) exit non-zero.

### How the app runs your script
The app keeps one long-lived Python worker (`python -m workshop.cli worker`) so a save -> chart reload takes a few
hundred milliseconds instead of seconds. For you this means: the script **and any helper `.py` files it imports from
its own folder are re-read on every run** (no stale code); `df` is a fresh copy each time (mutating it is safe);
module-level state does not survive between runs; heavy libraries (pandas, numpy) stay loaded. `print()` goes to the
worker's stderr. A run that takes longer than the timeout (setting `indicatorTimeoutSec`, default 30 s) is killed and
shown as an error; so is a script that crashes the interpreter (`os._exit`, native crash). `sys.exit()` is just an
error. Output values are rounded to the data's price precision + 2 digits (NQ: 4 decimals) to keep payloads small.

## Examples
| file | shows |
|---|---|
| `ema.py` | 20 EMA line on the main pane |
| `fvg.py` | 3-candle fair value gaps as zones, until filled / `max_bars` |
| `sessions_sweeps.py` | Asia high/low levels (ET) + BSL/SSL sweep markers (use <= 1h) |
| `rsi.py` | RSI(14) in its own pane with 30/70 guide lines |
| `demo_all.py` | all of the above in one script (lines, zones, rays incl. open-ended ones, markers, RSI sub-pane); composes its sibling scripts by file path and prefixes their parameters (`ema_length`, `fvg_min_gap`, `sess_max_sessions`, `rsi_length` ...). A template for building bigger indicators from small ones. It needs the four example scripts next to it. |

## In the app
Pick a script from the top-bar menu or the **Chart** tab sidebar (the `indicators/*.py` list + "Open file…"). The sidebar
builds one control per `PARAMS` entry (sliders/number fields for int and float with your `min`/`max`/`step`,
checkboxes for bool, selects for `choices`, text fields for str; `label` is the caption), keeps your overrides per script,
and shows the script source with the line of the last error highlighted. Anything you save is re-run automatically.
The sidebar collapses so the chart can use the full width; open/closed and width are remembered.
