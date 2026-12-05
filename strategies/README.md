# Strategies

Each `.py` file here is a backtestable strategy built on [Backtesting.py](https://kernc.github.io/backtesting.py/)
(`backtesting==0.6.6`, **AGPL-3.0**; see the main README). Edit by hand or let an agent write them; every run imports
the file fresh.

```
.venv/bin/python -m workshop.cli backtest run --config backtest_config.json   # writes the result JSON, prints a one-line status
```

## The contract

```python
from backtesting import Strategy

PARAMS = {                                    # optional; same schema as indicators/
    "fast": {"default": 9, "min": 2, "max": 100, "step": 1, "label": "Fast EMA"},
    "allow_short": {"default": True, "label": "Trade shorts"},
}

class MyStrategy(Strategy):                   # exactly ONE Strategy subclass in the file ...
    fast = 9                                  # PARAMS are injected as class attributes (defaults + overrides)
    allow_short = True

    def init(self): ...
    def next(self): ...

# ... or, with several classes, name the one to run:  STRATEGY = MyStrategy
```

* **Data**: `self.data.Open/High/Low/Close/Volume` are the raw (unadjusted) bars of the chart's window in **index
  points**. Futures roll gaps are present; open positions are force-closed on the last bar before a roll
  (`exit_reason: "roll"`) and the strategy does not trade that bar.
* **Sizing**: Backtesting.py runs in points with effectively unlimited cash, so sizes are whole **contracts**.
  `self.buy()` / `self.sell()` use the config's `contracts` (default 1); pass `size=<int >= 1>` to override.
* **Stops/targets**: `sl=` / `tp=` in price terms. They are reported per trade (`stop_loss`, `take_profit`) and the chart
  can draw the risk/reward box.
* **Tags**: `tag="..."` on `buy()`/`sell()` shows up in `trades[].tags`.
* **Never call `bt.plot()`** (or anything bokeh): plotting is disabled; the app renders results itself.
* `PARAMS` overrides are validated like indicator params (unknown names, wrong types, out-of-range are errors).
* Errors (syntax, exception in `init`/`next`, no/multiple strategies) never crash the app: the result has
  `meta.error` with the traceback and empty summary/trades/equity.

## Config file

```json
{
  "strategy": "strategies/ema_cross.py", "source": "data/databento", "timeframe": "5m",
  "start": 1700000000, "end": 1710000000, "max_bars": 300000, "params": {"fast": 5},
  "capital": 50000, "contracts": 1, "commission_per_contract": 4.5, "slippage_ticks": 1,
  "tick_size": 0.25, "point_value": 20, "force_close_on_roll": true, "out": "backtest_output.json"
}
```
Only `strategy`, `source` and `timeframe` are required. Relative paths resolve next to the config file. The window
(`start`/`end`/`max_bars`) selects exactly the bars `workshop.cli load` returns, so trades line up with the chart.

## Economics (NQ, all USD)

| | |
|---|---|
| capital | $50,000 |
| point value | $20 / point (tick 0.25 = $5) |
| commission | $4.50 per contract, round turn |
| slippage | 1 tick (0.25 pt) adverse, **per side** (so $10 per contract round trip) |
| contracts | 1 (default) |

`pnl = points x contracts x $20 - commission` after slippage on both fills. The equity curve is marked to market at every
bar close (open trades included), starts at capital, and is downsampled to at most 5000 points keeping extremes.
`max_drawdown` is negative USD (peak to trough of the MTM equity); `profit_factor` is `null` when there are no losing
trades; `win_rate` is 0..1. Fills use Backtesting.py semantics: orders placed in `next()` fill at the **next bar's open**;
stops/targets fill at their level (at the open when gapped through); a position still open at the end is closed at the
last bar's open (`exit_reason: "end"`).

## Examples

| file | idea | notable params |
|---|---|---|
| `ema_cross.py` | fast/slow EMA cross, ATR stop + target, reverses on the opposite cross | `fast slow atr_len sl_atr tp_atr allow_short` |
| `fvg_retest.py` | enter when price retests a fresh fair value gap and it holds | `min_gap max_age rr stop_buffer allow_short` |
| `session_sweep.py` | Asia high/low sweep reversal in the NY morning, flat by `exit_hour` ET | `asia_start_hour rr stop_buffer exit_hour allow_short` |
