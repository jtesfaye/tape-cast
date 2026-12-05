"""Run a `backtesting.Strategy` on a loaded bar frame and produce the SPEC 4.2 payload (USD, NQ economics).

Never raises for strategy/script problems: they become `meta.error` (full traceback with the user's file and line) and
an empty result, exactly like the indicator runner. See `economics.py` for the USD maths.
"""
from __future__ import annotations

import contextlib
import inspect
import math
import sys
import time
import traceback
import warnings
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from ..indicators.params import effective_params, parse_params
from ..indicators.runner import loaded_script
from ._btimport import import_backtesting
from .economics import (
    BT_CASH, BacktestConfig, TradeRec, apply_costs, build_equity, downsample_equity, empty_summary, summarize,
)


class StrategyError(Exception):
    """The script is structurally unusable as a strategy (no / ambiguous Strategy subclass)."""


# ------------------------------------------------------------------ strategy discovery

def _strategy_classes(mod) -> list[type]:
    bt = import_backtesting()
    return [
        v for v in vars(mod).values()
        if inspect.isclass(v) and issubclass(v, bt.Strategy) and v is not bt.Strategy and v.__module__ == mod.__name__
    ]


def has_strategy(mod) -> bool:
    try:
        return bool(_strategy_classes(mod)) or inspect.isclass(getattr(mod, "STRATEGY", None))
    except Exception:
        return False


def find_strategy(mod) -> type:
    """`STRATEGY = MyStrategy` if exported, else the single Strategy subclass defined in the module."""
    bt = import_backtesting()
    exported = getattr(mod, "STRATEGY", None)
    if exported is not None:
        if not (inspect.isclass(exported) and issubclass(exported, bt.Strategy)):
            raise StrategyError("STRATEGY must be a backtesting.Strategy subclass")
        return exported
    found = _strategy_classes(mod)
    if not found:
        raise StrategyError("no backtesting.Strategy subclass found in the script (define one, or export STRATEGY = MyStrategy)")
    if len(found) > 1:
        names = ", ".join(c.__name__ for c in found)
        raise StrategyError(f"found {len(found)} Strategy subclasses ({names}); export the one to run as STRATEGY = ...")
    return found[0]


def make_strategy(cls: type, params: dict, default_contracts: int, pre_roll: frozenset) -> type:
    """Subclass of the user's strategy with PARAMS injected as class attributes plus the workshop guard:
    whole-contract sizing (default size = contracts) and a forced close on the last bar before a roll."""

    class _Guard:
        _wk_pre_roll: frozenset = frozenset()
        _wk_default_size: int = 1

        def _wk_size(self, size):
            if size is None:
                return self._wk_default_size
            ok = (not isinstance(size, bool) and isinstance(size, (int, float, np.integer, np.floating))
                  and math.isfinite(float(size)) and float(size).is_integer() and size >= 1)
            if not ok:
                raise ValueError(
                    f"order size must be a whole number of contracts >= 1, got {size!r}; "
                    "fractions of equity are not supported (omit size to trade the configured contracts)")
            return int(size)

        def buy(self, *, size=None, **kw):
            return super().buy(size=self._wk_size(size), **kw)

        def sell(self, *, size=None, **kw):
            return super().sell(size=self._wk_size(size), **kw)

        def next(self):
            if (len(self.data) - 1) in self._wk_pre_roll:
                # Last bar before a contract roll: drop pending orders and flatten. The close fills at the first
                # post-roll bar's open in Backtesting.py; the engine re-prices it to this bar's close afterwards.
                for o in self.orders:
                    o.cancel()
                if self.position:
                    self.position.close()
                return
            super().next()

    contracts = params.get("contracts", default_contracts)
    if isinstance(contracts, bool) or not isinstance(contracts, (int, float)) or contracts != int(contracts) or contracts < 1:
        raise ValueError(f"parameter 'contracts' must be a whole number >= 1, got {contracts!r}")
    ns: dict[str, Any] = {"contracts": int(contracts), **params,
                          "_wk_pre_roll": pre_roll, "_wk_default_size": int(contracts)}
    return type(cls.__name__, (_Guard, cls), ns)


# ------------------------------------------------------------------ helpers

def _tags(v: Any) -> list[str]:
    if v is None or (isinstance(v, float) and math.isnan(v)):
        return []
    if isinstance(v, (list, tuple, set)):
        return [str(x) for x in v]
    return [s.strip() for s in str(v).split(",") if s.strip()]


def _opt(v: Any) -> float | None:
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return round(f, 4) if math.isfinite(f) else None


def derive_exit_reason(direction: int, exit_price: float, sl: float | None, tp: float | None,
                       exit_idx: int, n: int, last_open: float) -> str:
    """sl / tp (also when gapped through) / end (finalized at the last bar) / signal (strategy closed it)."""
    if sl is not None and ((direction > 0 and exit_price <= sl) or (direction < 0 and exit_price >= sl)):
        return "sl"
    if tp is not None and ((direction > 0 and exit_price >= tp) or (direction < 0 and exit_price <= tp)):
        return "tp"
    if exit_idx == n - 1 and exit_price == last_open:
        return "end"
    return "signal"


def _bt_frame(df: pd.DataFrame) -> pd.DataFrame:
    idx = df.index
    idx = idx.tz_convert("UTC").tz_localize(None) if getattr(idx, "tz", None) is not None else idx
    return pd.DataFrame(
        {"Open": df["open"].to_numpy("float64"), "High": df["high"].to_numpy("float64"),
         "Low": df["low"].to_numpy("float64"), "Close": df["close"].to_numpy("float64"),
         "Volume": df["volume"].to_numpy("float64")},
        index=pd.DatetimeIndex(idx, name="datetime"),
    )


def roll_bar_indices(times: np.ndarray, roll_times: list[int] | None) -> tuple[set[int], set[int]]:
    """(last bar before each roll, first bar of each roll) for rolls strictly inside the data."""
    pre: set[int] = set()
    post: set[int] = set()
    n = len(times)
    for r in roll_times or []:
        j = int(np.searchsorted(times, r, side="left"))
        if 0 < j < n:
            pre.add(j - 1)
            post.add(j)
    return pre, post


def _error_payload(cfg: BacktestConfig, meta: dict, tb: str) -> dict:
    meta = dict(meta)
    meta["error"] = tb
    return {"meta": meta, "summary": empty_summary(cfg), "equity_curve": [], "trades": []}


# ------------------------------------------------------------------ the run

def run_on_frame(cfg: BacktestConfig, df: pd.DataFrame, roll_times: list[int] | None, *, load_ms: int = 0,
                 t_total: float | None = None) -> dict:
    """Backtest `cfg.strategy` on `df` (UTC DatetimeIndex + open/high/low/close/volume/time columns)."""
    t_total = time.perf_counter() if t_total is None else t_total
    if not Path(cfg.strategy).is_file():
        raise FileNotFoundError(f"strategy script not found: {cfg.strategy}")
    times = df["time"].to_numpy("int64")
    n = len(df)
    meta: dict[str, Any] = {
        "strategy": None, "script_name": Path(cfg.strategy).name, "error": None, "timeframe": cfg.timeframe,
        "bar_count": n, "params": {}, "params_schema": [], "load_ms": load_ms, "run_ms": 0, "total_ms": 0,
        "assumptions": cfg.assumptions(), "notes": [], "warnings": [], "roll_closes": 0,
    }
    if n < 3:
        return _error_payload(cfg, meta, f"ValueError: need at least 3 bars to backtest, got {n}")

    pre_roll, post_roll = roll_bar_indices(times, roll_times if cfg.force_close_on_roll else None)
    result: dict | None = None
    try:
        bt = import_backtesting()
        with loaded_script(cfg.strategy) as mod:
            specs = parse_params(getattr(mod, "PARAMS", None))
            meta["params_schema"] = [s.to_dict() for s in specs]
            params = effective_params(specs, cfg.params)
            meta["params"] = params
            cls = find_strategy(mod)
            meta["strategy"] = cls.__name__
            strat = make_strategy(cls, params, cfg.contracts, frozenset(pre_roll))
            data = _bt_frame(df)
            backtest = bt.Backtest(
                data, strat, cash=BT_CASH, commission=0.0, margin=1.0, trade_on_close=False,
                hedging=cfg.hedging, exclusive_orders=cfg.exclusive_orders, finalize_trades=True,
            )
            t1 = time.perf_counter()
            with warnings.catch_warnings(record=True) as caught, contextlib.redirect_stdout(sys.stderr):
                warnings.simplefilter("always")
                stats = backtest.run()
            meta["run_ms"] = int(round((time.perf_counter() - t1) * 1000))
            # only Backtesting.py's own UserWarnings (e.g. "broker canceled an order"); library deprecations are noise
            meta["warnings"] = sorted({str(w.message)[:200] for w in caught if issubclass(w.category, UserWarning)})[:20]
            result = _assemble(cfg, df, times, stats["_trades"], post_roll, meta)
    except (Exception, SystemExit):
        return _finish(_error_payload(cfg, meta, traceback.format_exc()), t_total)
    return _finish(result, t_total)


def _finish(payload: dict, t_total: float) -> dict:
    payload["meta"]["total_ms"] = int(round((time.perf_counter() - t_total) * 1000))
    return payload


def _assemble(cfg: BacktestConfig, df: pd.DataFrame, times: np.ndarray, tr: pd.DataFrame, post_roll: set[int], meta: dict) -> dict:
    n = len(times)
    close, open_ = df["close"].to_numpy("float64"), df["open"].to_numpy("float64")
    recs: list[TradeRec] = []
    roll_closes = 0
    for row in tr.itertuples(index=False):
        size = int(row.Size)
        direction = 1 if size > 0 else -1
        e, x = int(row.EntryBar), int(row.ExitBar)
        exit_raw = float(row.ExitPrice)
        sl, tp = _opt(row.SL), _opt(row.TP)
        if x in post_roll and e < x:
            # Held across a roll: Backtesting.py closed it at the first post-roll bar's open (a different contract, so
            # the raw price jumps). Re-price to the last pre-roll bar's close, on the contract the trade was in.
            x, exit_raw, reason = x - 1, float(close[x - 1]), "roll"
            roll_closes += 1
        else:
            reason = derive_exit_reason(direction, exit_raw, sl, tp, x, n, float(open_[n - 1]))
        recs.append(apply_costs(TradeRec(
            entry_idx=e, exit_idx=x, direction=direction, contracts=abs(size), entry_raw=float(row.EntryPrice),
            exit_raw=exit_raw, stop_loss=sl, take_profit=tp, tags=_tags(row.Tag), exit_reason=reason), cfg))
    recs.sort(key=lambda t: (t.entry_idx, t.exit_idx))
    equity = build_equity(close, recs, cfg)
    summary, notes = summarize(recs, equity, times, cfg)
    if not recs:
        notes.append("the strategy placed no trades in this window")
    meta["notes"] = notes
    meta["roll_closes"] = roll_closes
    trades = [{
        "id": f"T-{i:03d}",
        "side": "LONG" if t.direction > 0 else "SHORT",
        "entry_time": int(times[t.entry_idx]),
        "entry_price": round(t.entry_fill, 4),
        "exit_time": int(times[t.exit_idx]),
        "exit_price": round(t.exit_fill, 4),
        "stop_loss": t.stop_loss,
        "take_profit": t.take_profit,
        "pnl": round(t.pnl, 2),
        "tags": t.tags,
        # ---- extras ----
        "size": t.contracts,
        "pnl_points": round(t.pnl_points, 4),
        "gross_pnl": round(t.gross_usd, 2),
        "commission": round(t.commission, 2),
        "slippage": round(t.slippage_usd, 2),
        "bars_held": t.exit_idx - t.entry_idx + 1,
        "exit_reason": t.exit_reason,
    } for i, t in enumerate(recs, start=1)]
    return {"meta": meta, "summary": summary, "equity_curve": downsample_equity(times, equity), "trades": trades}
