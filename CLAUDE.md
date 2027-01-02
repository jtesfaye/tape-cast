# Writing indicators and strategies

This app runs your Python scripts against NQ futures bars and draws the result. Put indicator scripts in `indicators/` and strategy scripts in `strategies/`. The top-bar picker lists every `*.py` in that folder that does not start with `.` or `_`, plus "Open file…" for any other `.py`. With Auto-Reload on (default), saving the active script re-runs it and re-describes `PARAMS`. The script and any helper `.py` it imports from its own folder are re-read every run; module-level state does not persist. Mutating `df` is safe (you get a copy).

Work from the repo root. The `workshop` package is already installed in `.venv`.

## Market data

`compute(df, params)` receives a pandas DataFrame with a UTC `DatetimeIndex` (name `datetime`) and columns:

- `open`, `high`, `low`, `close` — float64, index points
- `volume` — numeric
- `time` — int, UTC epoch **seconds** (same instants as the index)

These are exactly the bars `workshop.cli load` returns for the same `--source --timeframe --start --end --max-bars`.

- Source data is 1-minute. Timeframes: `1m`, `5m`, `15m`, `1h`, `4h`, `1D`. `15s` is not available.
- Default window when start/end are omitted: 1m = 30 days, 5m = 120 days, 15m = 365 days, 1h/4h/1D = all history, then capped at `--max-bars` (default 300000).
- Prices are a **raw, unadjusted** continuous front-month (highest-volume outright per UTC day). Rolls happen at the **UTC-day boundary** and leave a price jump — do not treat those jumps as signals.
- Default dataset: `/Volumes/My Passport/HistoricalData/NQ-5-Year_data-per-day/GLBX-20261202-SXPDMNKRXE`.

## Indicators

Define an optional module-level `PARAMS` dict and a required `compute(df, params)` that returns a dict of overlays.

### PARAMS

Map each name to a plain value (`20`, `2.0`, `True`, `"#3b82f6"`) or a spec dict:

```
{"default": <required>, "type": "int"|"float"|"bool"|"str"|"choice", "min", "max", "step", "choices", "label"}
```

- `type` is inferred from `default` when omitted; it becomes `choice` if `choices` is set. `default` must be in `choices`. Allowed types: `int`, `float`, `bool`, `str`, `choice`.
- `min` / `max` / `step` apply only to int and float (`step` must be > 0). `label` is the UI caption (else the name).
- Unknown spec keys, a missing `default`, or an invalid default are errors.
- Effective `params` = defaults merged with UI or CLI overrides, coerced to the declared type. Unknown override names, wrong types, and out-of-range values are errors.

The in-app panel builds a slider plus number field for int/float, a toggle for bool, a select for choice, and a text field for str.

### `compute()` output

Return a dict with any of `lines`, `zones`, `horizontal_levels`, `markers` (all optional; missing means empty). No other top-level keys. Times: int epoch seconds, or `pd.Timestamp` / `datetime` (naive = UTC). **Milliseconds are rejected.** NaN/inf are dropped from line data and rejected everywhere else. Output values are rounded to the data's price precision + 2 (NQ: 4 decimals). `print()` goes to stderr.

**lines** — required: `data`

- `id` (default `line_{i}`, must be unique), `name` (default id), `color` (default `#3b82f6`), `lineWidth` int 1–4 (default 2), `pane` (default `"main"`; any other name, e.g. `"rsi"`, becomes a sub-pane), optional `lineStyle` of `solid` | `dashed` | `dotted`.
- `data`: a `pd.Series` (DatetimeIndex or epoch-seconds index) or a list of `{time, value}` or `(time, value)`. Unsorted is fine; duplicate times: last wins.

**zones** — required: `startTime`, `endTime`, `topPrice`, `bottomPrice`

- `id`, `label`, `fillColor` (default `rgba(59, 130, 246, 0.18)`), `borderColor` (default `rgba(59, 130, 246, 0.6)`). `endTime` must be >= `startTime`. top/bottom are swapped if inverted.

**horizontal_levels** — required: `price`, `startTime`

- `id`, `label`, `endTime` (`None` = ray to the right edge of the chart), `color` (default `#f59e0b`), `lineStyle` `solid` | `dashed` | `dotted` (default `solid`).

**markers** — required: `time`

- `position` `aboveBar` | `belowBar` | `inBar` (default `aboveBar`), `shape` `arrowUp` | `arrowDown` | `circle` | `square` (default `circle`), `color` (default `#f59e0b`), `text` (default `""`). No `id`. Sorted by time in the output.

Colors: `#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb()` / `rgba()` / `hsl()` / `hsla()`, or a CSS color name.

### Example

```python
PARAMS = {
    "length": {"default": 20, "min": 2, "max": 200, "step": 1, "label": "SMA length"},
    "show_band": {"default": True, "label": "Show high/low band"},
    "style": {"default": "solid", "choices": ["solid", "dashed", "dotted"], "label": "Line style"},
}

def compute(df, params):
    n = params["length"]
    sma = df["close"].rolling(n).mean()  # NaNs in the warm-up are dropped
    last = sma.dropna().iloc[-1]
    out = {
        "lines": [{
            "id": "sma", "name": f"SMA {n}", "color": "#3b82f6",
            "lineWidth": 2, "pane": "main", "lineStyle": params["style"],
            "data": sma,
        }],
        "horizontal_levels": [{
            "id": "sma_ray", "label": "SMA", "price": float(last),
            "startTime": int(df["time"].iloc[-50]), "endTime": None,
            "color": "#3b82f6", "lineStyle": "dashed",
        }],
        "markers": [{
            "time": int(df["time"].iloc[-1]),
            "position": "aboveBar", "shape": "circle",
            "color": "#f59e0b", "text": "last",
        }],
    }
    if params["show_band"]:
        window = df.iloc[-20:]
        out["zones"] = [{
            "id": "band", "label": "Recent range",
            "startTime": int(window["time"].iloc[0]), "endTime": int(window["time"].iloc[-1]),
            "topPrice": float(window["high"].max()), "bottomPrice": float(window["low"].min()),
            "fillColor": "rgba(59, 130, 246, 0.18)",
            "borderColor": "rgba(59, 130, 246, 0.6)",
        }]
    return out
```

```
.venv/bin/python -m workshop.cli indicator describe --script indicators/foo.py --out /tmp/params.json
.venv/bin/python -m workshop.cli indicator run --script indicators/foo.py \
  --source "/Volumes/My Passport/HistoricalData/NQ-5-Year_data-per-day/GLBX-20261202-SXPDMNKRXE" \
  --timeframe 5m [--start ISO|epoch] [--end ISO|epoch] [--max-bars N] \
  [--params-json '{"length": 50}'] --out indicator_output.json
```

Output shape: `{meta: {script_name, execution_ms, load_ms, total_ms, bar_count, timeframe, params, params_schema, error}, overlays: {lines, zones, horizontal_levels, markers}}`. A script problem (syntax, exception, bad return, bad params) writes the full traceback (file + line) to `meta.error`, leaves overlays empty, and still exits 0. Only runner failures (bad args, missing file or dataset) exit non-zero.

The app runs scripts in a persistent worker. A run longer than `indicatorTimeoutSec` (default **30s**) is killed and shown as an error. `sys.exit()` is an error.

## Strategies

Use Backtesting.py `0.6.6`. Define exactly one `backtesting.Strategy` subclass, or export `STRATEGY = MyClass` if the file has several. Use the same `PARAMS` schema as indicators; values are injected as class attributes (along with `contracts` from the run config). **Never call `bt.plot()`.**

In `init`, precompute with `self.I(...)`. In `next`, call `self.buy()`, `self.sell()`, or `self.position.close()`. Orders placed in `next()` fill at the **next bar's open**. `sl=` / `tp=` are prices; they fill at the level, or at the open if gapped through. `tag="..."` (string or list) becomes `trades[].tags`. Omit `size` to use the configured contracts; if you pass `size`, it must be a whole number >= 1 (fractions of equity are rejected). A position still open at the last bar is closed at that bar's open (`exit_reason: "end"`). Do not trade the last bar before a contract roll: with `force_close_on_roll` on (default) the runner flattens there (`exit_reason: "roll"`).

`self.data.Open` / `High` / `Low` / `Close` / `Volume` are the same raw bars as the chart, in index points.

### Economics (NQ defaults, all USD)

- Capital $50,000; 1 contract; $20 per point; tick 0.25 ($5).
- Commission $4.50 per contract **round turn**.
- Slippage 1 tick (0.25 pt) adverse **per side** ($10 per contract round trip).
- `pnl = points * contracts * 20 - commission` after slippage on both fills.
- Equity is marked to market at every bar close, starts at capital, and is downsampled to at most 5000 points.
- `max_drawdown` is a negative USD number; `profit_factor` is `null` when there are no losers; `win_rate` is 0..1.
- Prices are raw / unadjusted; rolls at the UTC-day boundary.

Override in the config: `capital`, `contracts`, `commission_per_contract`, `slippage_ticks`, `tick_size`, `point_value`, `force_close_on_roll`.

### Example

```python
import pandas as pd
from backtesting import Strategy

PARAMS = {
    "length": {"default": 20, "min": 5, "max": 100, "step": 1, "label": "SMA length"},
    "allow_short": {"default": False, "label": "Trade shorts"},
}

class SmaCross(Strategy):
    length = 20
    allow_short = False

    def init(self):
        self.sma = self.I(
            lambda s, n: pd.Series(s).rolling(int(n)).mean().to_numpy(),
            self.data.Close, self.length, name="SMA",
        )

    def next(self):
        sma = self.sma[-1]
        if sma != sma:  # NaN during warm-up
            return
        price = self.data.Close[-1]
        if price > sma and not self.position:
            self.buy(sl=price * 0.995, tp=price * 1.01, tag="SMA")
        elif self.allow_short and price < sma and not self.position:
            self.sell(sl=price * 1.005, tp=price * 0.99, tag="SMA")
```

```
# backtest_config.json — only strategy, source, and timeframe are required
{
  "strategy": "strategies/foo.py",
  "source": "/Volumes/My Passport/HistoricalData/NQ-5-Year_data-per-day/GLBX-20261202-SXPDMNKRXE",
  "timeframe": "5m",
  "params": {"length": 20},
  "capital": 50000,
  "contracts": 1,
  "commission_per_contract": 4.5,
  "slippage_ticks": 1,
  "out": "backtest_output.json"
}

.venv/bin/python -m workshop.cli backtest run --config backtest_config.json
```

`backtest_output.json` contains `meta` (script_name, strategy, params, params_schema, error, timings, assumptions, notes, roll_closes), `summary` (net_pnl, win_rate, profit_factor, max_drawdown, total_trades, plus ending_equity, return_pct, commissions, slippage_cost, sharpe, exposure_pct, bars, and others), `equity_curve` as `[{time, value}]`, and `trades` as `[{id` (`"T-001"`), `side` (`LONG`|`SHORT`), `entry_time`, `entry_price`, `exit_time`, `exit_price`, `stop_loss`, `take_profit`, `pnl`, `tags`, `size`, `pnl_points`, `bars_held`, `exit_reason`, …}]`. Times are epoch seconds of the active timeframe. Same error policy as indicators (exit 0, `meta.error` set). Backtest timeout default **120s**.

## Rules

- No lookahead. In an indicator, a feature attached to bar `i` may only use `df.iloc[:i+1]`. In a strategy, `next()` already only sees bars up to now; a signal based on `[-1]` fills at the next open.
- Vectorize with pandas / numpy, and use `self.I` in strategies. Stay under the worker timeout.
- Libraries in `.venv`: Python 3.12, `pandas`, `numpy`, `pyarrow`, `databento`, `backtesting==0.6.6`, and the stdlib. Do not assume ta-lib or scipy.
- Script errors show as a non-blocking toast with the traceback, a "Copy Traceback for Agent" button, and the failing line highlighted in the Chart sidebar (indicators) or the Backtest strategy pane (strategies). The last good overlays or trades stay on the chart, dimmed.
- Import sibling helpers from the same folder by module name (see `indicators/demo_all.py`).
