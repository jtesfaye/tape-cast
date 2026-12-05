"""NQ futures economics for Backtesting.py results (pure functions, no backtesting import).

Backtesting.py works in price units with whole-number sizes. We run it in *points* with an enormous cash
balance so that sizing in contracts is exact and never margin-limited, then convert in USD ourselves:

    per-contract points  = (exit_fill - entry_fill) * direction
    gross USD            = points * contracts * point_value                (NQ: $20 per point)
    commission           = commission_per_contract (round turn) * contracts (NQ default: $4.50)
    net pnl              = gross USD - commission

Slippage is applied to the fills, adversely, per side: a long buys `slippage_ticks * tick_size` above and sells
the same below the raw price (NQ default: 1 tick = 0.25 points = $5 per contract per side).

The USD equity curve is marked to market on every bar close:

    equity[k] = capital + sum(net pnl of trades closed at or before bar k)
                        + sum over trades open at bar k of  direction*contracts*point_value*(close[k]-entry_fill)
                                                           - the commission paid at entry (half of round turn)

which equals `(Backtesting.py equity in points - starting cash) * point_value + capital - costs paid so far`
whenever no trade is re-priced (verified in the tests), and stays correct when a position is force-closed at a roll.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import numpy as np

# ---- NQ defaults -------------------------------------------------------------------------------------------
POINT_VALUE = 20.0  # USD per index point
TICK_SIZE = 0.25  # points ($5)
COMMISSION_PER_CONTRACT = 4.5  # USD, round turn
SLIPPAGE_TICKS = 1.0  # per side
CAPITAL = 50_000.0  # USD
BT_CASH = 1e9  # points: "infinite" so sizing in contracts is never margin-limited
MAX_EQUITY_POINTS = 5000


class ConfigError(ValueError):
    """The backtest config is invalid (a runner/argument failure, not a script error)."""


_KEYS = {
    "strategy", "source", "timeframe", "start", "end", "max_bars", "params", "capital", "contracts",
    "commission_per_contract", "slippage_ticks", "tick_size", "point_value", "force_close_on_roll",
    "roll_times", "out", "hedging", "exclusive_orders",
}


def _num(d: dict, key: str, default: float, *, minimum: float | None = None, positive: bool = False) -> float:
    v = d.get(key, default)
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v):
        raise ConfigError(f"config.{key} must be a finite number, got {v!r}")
    if positive and v <= 0:
        raise ConfigError(f"config.{key} must be > 0, got {v}")
    if minimum is not None and v < minimum:
        raise ConfigError(f"config.{key} must be >= {minimum}, got {v}")
    return float(v)


@dataclass
class BacktestConfig:
    strategy: str
    source: str
    timeframe: str = "5m"
    start: int | None = None
    end: int | None = None
    max_bars: int = 300_000
    params: dict = field(default_factory=dict)
    capital: float = CAPITAL
    contracts: int = 1
    commission_per_contract: float = COMMISSION_PER_CONTRACT
    slippage_ticks: float = SLIPPAGE_TICKS
    tick_size: float = TICK_SIZE
    point_value: float = POINT_VALUE
    force_close_on_roll: bool = True
    roll_times: list[int] | None = None  # epoch seconds of roll boundaries; None = from the dataset's roll info
    out: str | None = None
    hedging: bool = False
    exclusive_orders: bool = False

    @classmethod
    def from_dict(cls, d: Any, base_dir: Path | None = None) -> "BacktestConfig":
        from ..data.generic_loader import parse_time_arg

        if not isinstance(d, dict):
            raise ConfigError("backtest config must be a JSON object")
        unknown = set(d) - _KEYS
        if unknown:
            raise ConfigError(f"unknown config key(s) {sorted(unknown)}; allowed: {sorted(_KEYS)}")
        for req in ("strategy", "source"):
            if not isinstance(d.get(req), str) or not d[req]:
                raise ConfigError(f"config.{req} (string) is required")

        def path(p: str) -> str:
            q = Path(p)
            if base_dir is not None and not q.is_absolute() and (base_dir / q).exists():
                return str((base_dir / q).resolve())
            return p

        def when(key: str) -> int | None:
            v = d.get(key)
            if v is None:
                return None
            if isinstance(v, bool):
                raise ConfigError(f"config.{key} must be epoch seconds or an ISO string")
            return int(v) if isinstance(v, (int, float)) else parse_time_arg(str(v))

        contracts = d.get("contracts", 1)
        if isinstance(contracts, bool) or not isinstance(contracts, (int, float)) or contracts != int(contracts) or contracts < 1:
            raise ConfigError(f"config.contracts must be a whole number >= 1 (fractions are not allowed), got {contracts!r}")
        params = d.get("params") or {}
        if not isinstance(params, dict):
            raise ConfigError("config.params must be an object")
        rolls = d.get("roll_times")
        if rolls is not None and (not isinstance(rolls, list) or not all(isinstance(x, (int, float)) for x in rolls)):
            raise ConfigError("config.roll_times must be a list of epoch seconds")
        return cls(
            strategy=path(d["strategy"]), source=path(d["source"]),
            timeframe=str(d.get("timeframe", "5m")), start=when("start"), end=when("end"),
            max_bars=int(_num(d, "max_bars", 300_000, positive=True)), params=params,
            capital=_num(d, "capital", CAPITAL, positive=True), contracts=int(contracts),
            commission_per_contract=_num(d, "commission_per_contract", COMMISSION_PER_CONTRACT, minimum=0),
            slippage_ticks=_num(d, "slippage_ticks", SLIPPAGE_TICKS, minimum=0),
            tick_size=_num(d, "tick_size", TICK_SIZE, positive=True),
            point_value=_num(d, "point_value", POINT_VALUE, positive=True),
            force_close_on_roll=bool(d.get("force_close_on_roll", True)),
            roll_times=[int(x) for x in rolls] if rolls is not None else None,
            out=d.get("out"), hedging=bool(d.get("hedging", False)),
            exclusive_orders=bool(d.get("exclusive_orders", False)),
        )

    @property
    def slippage_points(self) -> float:
        return self.slippage_ticks * self.tick_size

    def assumptions(self) -> dict:
        return {
            "capital": self.capital, "contracts": self.contracts, "point_value": self.point_value,
            "tick_size": self.tick_size, "commission_per_contract_round_turn": self.commission_per_contract,
            "slippage_ticks_per_side": self.slippage_ticks, "force_close_on_roll": self.force_close_on_roll,
            "hedging": self.hedging, "exclusive_orders": self.exclusive_orders,
            "prices": "raw front-month continuous (not back-adjusted)",
        }


@dataclass
class TradeRec:
    """A closed trade in bar-index space, with fills (slippage included) and USD results."""
    entry_idx: int
    exit_idx: int
    direction: int  # +1 long, -1 short
    contracts: int
    entry_raw: float
    exit_raw: float
    entry_fill: float = 0.0
    exit_fill: float = 0.0
    pnl_points: float = 0.0  # per contract, after slippage
    gross_usd: float = 0.0
    commission: float = 0.0
    slippage_usd: float = 0.0
    pnl: float = 0.0  # net USD
    stop_loss: float | None = None
    take_profit: float | None = None
    tags: list[str] = field(default_factory=list)
    exit_reason: str = "signal"


def apply_costs(t: TradeRec, cfg: BacktestConfig) -> TradeRec:
    """Fill prices with adverse slippage per side, then USD pnl net of commission."""
    slip = cfg.slippage_points
    t.entry_fill = t.entry_raw + t.direction * slip
    t.exit_fill = t.exit_raw - t.direction * slip
    t.pnl_points = (t.exit_fill - t.entry_fill) * t.direction
    t.gross_usd = t.pnl_points * t.contracts * cfg.point_value
    t.commission = cfg.commission_per_contract * t.contracts
    t.slippage_usd = 2 * slip * t.contracts * cfg.point_value
    t.pnl = t.gross_usd - t.commission
    return t


def build_equity(close: np.ndarray, trades: list[TradeRec], cfg: BacktestConfig) -> np.ndarray:
    """USD equity per bar, marked to market on each bar's close (see module docstring)."""
    n = len(close)
    eq = np.full(n, cfg.capital, dtype="float64")
    realized = np.zeros(n + 1, dtype="float64")
    for t in trades:
        e, x = t.entry_idx, t.exit_idx
        half_comm = cfg.commission_per_contract * t.contracts / 2.0
        if x > e:  # open from the entry bar's close up to (not including) the exit bar
            eq[e:x] += t.direction * t.contracts * cfg.point_value * (close[e:x] - t.entry_fill) - half_comm
        realized[x] += t.pnl
    eq += np.cumsum(realized[:n])
    return eq


def downsample_equity(times: np.ndarray, values: np.ndarray, max_points: int = MAX_EQUITY_POINTS) -> list[dict]:
    """<= max_points (time, value) points that always keep the first/last point and every bucket's min and max."""
    n = len(values)
    if n == 0:
        return []
    if n <= max_points:
        keep = np.arange(n)
    else:
        buckets = max(1, (max_points - 2) // 2)
        edges = np.linspace(0, n, buckets + 1, dtype="int64")
        keep_set = {0, n - 1}
        for a, b in zip(edges[:-1], edges[1:]):
            if b <= a:
                continue
            seg = values[a:b]
            keep_set.add(int(a + np.argmin(seg)))
            keep_set.add(int(a + np.argmax(seg)))
        keep = np.array(sorted(keep_set), dtype="int64")
    return [{"time": int(times[i]), "value": round(float(values[i]), 2)} for i in keep]


def _finite(x: float | None) -> float | None:
    return None if x is None or not math.isfinite(x) else float(x)


def summarize(trades: list[TradeRec], equity: np.ndarray, times: np.ndarray, cfg: BacktestConfig) -> tuple[dict, list[str]]:
    """Spec summary fields plus extras; returns (summary, notes)."""
    notes: list[str] = []
    pnls = np.array([t.pnl for t in trades], dtype="float64")
    n = len(trades)
    wins, losses = pnls[pnls > 0], pnls[pnls < 0]
    gross_win, gross_loss = float(wins.sum()), float(-losses.sum())
    if gross_loss > 0:
        profit_factor: float | None = gross_win / gross_loss
    else:
        profit_factor = None
        if n:
            notes.append("profit_factor is null: there were no losing trades (gross loss = 0)")
    peak = np.maximum.accumulate(equity) if len(equity) else equity
    dd = equity - peak if len(equity) else equity
    max_dd = float(dd.min()) if len(dd) else 0.0
    max_dd_pct = float((dd / peak).min()) if len(dd) else 0.0

    sharpe = None
    if len(equity) > 2:
        day = times // 86400
        last_of_day = np.flatnonzero(np.append(day[1:] != day[:-1], True))
        daily = equity[last_of_day]
        if len(daily) > 2:
            rets = np.diff(daily) / daily[:-1]
            sd = float(rets.std(ddof=1))
            if sd > 0:
                sharpe = float(rets.mean() / sd * math.sqrt(252))
            else:
                notes.append("sharpe is null: zero variance of daily returns")
    held = np.zeros(len(equity), dtype=bool)
    for t in trades:
        held[t.entry_idx:t.exit_idx + 1] = True
    summary = {
        "net_pnl": round(float(pnls.sum()), 2),
        "win_rate": round(float(len(wins) / n), 6) if n else 0.0,
        "profit_factor": None if profit_factor is None else round(profit_factor, 4),
        "max_drawdown": round(max_dd, 2),
        "total_trades": n,
        # ---- extras ----
        "starting_capital": cfg.capital,
        "ending_equity": round(float(equity[-1]), 2) if len(equity) else cfg.capital,
        "return_pct": round(float(equity[-1] / cfg.capital - 1) * 100, 4) if len(equity) else 0.0,
        "max_dd_pct": round(max_dd_pct * 100, 4),
        "gross_profit": round(gross_win, 2),
        "gross_loss": round(-gross_loss, 2),
        "avg_trade": round(float(pnls.mean()), 2) if n else 0.0,
        "avg_win": round(float(wins.mean()), 2) if len(wins) else 0.0,
        "avg_loss": round(float(losses.mean()), 2) if len(losses) else 0.0,
        "expectancy": round(float(pnls.mean()), 2) if n else 0.0,
        "best_trade": round(float(pnls.max()), 2) if n else 0.0,
        "worst_trade": round(float(pnls.min()), 2) if n else 0.0,
        "winning_trades": int(len(wins)),
        "losing_trades": int(len(losses)),
        "commissions": round(float(sum(t.commission for t in trades)), 2),
        "slippage_cost": round(float(sum(t.slippage_usd for t in trades)), 2),
        "sharpe": None if sharpe is None else round(sharpe, 4),
        "exposure_pct": round(float(held.mean()) * 100, 2) if len(held) else 0.0,
        "avg_bars_held": round(float(np.mean([t.exit_idx - t.entry_idx + 1 for t in trades])), 2) if n else 0.0,
        "start_time": int(times[0]) if len(times) else None,
        "end_time": int(times[-1]) if len(times) else None,
        "bars": int(len(times)),
    }
    return summary, notes


def empty_summary(cfg: BacktestConfig | None = None) -> dict:
    return {"net_pnl": 0.0, "win_rate": 0.0, "profit_factor": None, "max_drawdown": 0.0, "total_trades": 0,
            "starting_capital": cfg.capital if cfg else CAPITAL}
