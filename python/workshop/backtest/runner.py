"""`workshop.cli backtest run --config <path>` and the worker's `backtest` op.

Config (JSON object, see `economics.BacktestConfig`): strategy, source, timeframe, start, end, max_bars, params,
capital, contracts, commission_per_contract, slippage_ticks, tick_size, point_value, force_close_on_roll, out, ...
Bars come from the same loader/cache/windows as the chart (`FrameCache`), so a backtest sees exactly the bars on screen.

Error policy mirrors the indicator runner: problems in the strategy (syntax error, exception, bad order size, bad
output) are written to `meta.error` as a full traceback and the process exits 0; only runner failures (bad config,
missing strategy/dataset) raise.
"""
from __future__ import annotations

import json
import os
import tempfile
import time
import traceback
import uuid
from pathlib import Path

from ..data.resample import check_timeframe
from ..indicators.frames import FrameCache, roll_boundaries
from .economics import BacktestConfig, ConfigError
from .engine import run_on_frame

DEFAULT_OUT = Path(tempfile.gettempdir()) / "backtest-workshop" / "backtest_output.json"


def run_backtest(config: dict | BacktestConfig, cache: FrameCache | None = None, *,
                 base_dir: Path | None = None) -> dict:
    """Load the bars, run the strategy, return the payload (never raises for strategy errors)."""
    t_total = time.perf_counter()
    cfg = config if isinstance(config, BacktestConfig) else BacktestConfig.from_dict(config, base_dir)
    check_timeframe(cfg.timeframe)
    if not Path(cfg.strategy).is_file():
        raise FileNotFoundError(f"strategy script not found: {cfg.strategy}")
    cache = cache or FrameCache()
    df, _meta, load_ms, _hit = cache.get(cfg.source, cfg.timeframe, cfg.start, cfg.end, cfg.max_bars)  # raises if missing
    rolls = cfg.roll_times if cfg.roll_times is not None else roll_boundaries(cfg.source)
    return run_on_frame(cfg, df.copy(), rolls, load_ms=load_ms, t_total=t_total)


def dumps_strict(payload: dict) -> str:
    """Compact strict JSON. A non-finite value that slipped through becomes a structured error, never a crash."""
    try:
        return json.dumps(payload, allow_nan=False, separators=(",", ":"))
    except ValueError:
        meta = dict(payload.get("meta") or {})
        meta["error"] = "Backtest output is not valid strict JSON:\n" + traceback.format_exc()
        err = {
            "meta": meta,
            "summary": {"net_pnl": 0.0, "win_rate": 0.0, "profit_factor": None, "max_drawdown": 0.0, "total_trades": 0},
            "equity_curve": [], "trades": [],
        }
        return json.dumps(err, allow_nan=False, separators=(",", ":"), default=str)


def write_output(payload: dict, out: str | Path) -> None:
    p = Path(out)
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_name(f".{p.name}.{uuid.uuid4().hex}.tmp")
    tmp.write_text(dumps_strict(payload))
    os.replace(tmp, p)


def load_config_file(path: str | Path) -> tuple[dict, Path]:
    p = Path(path)
    if not p.is_file():
        raise FileNotFoundError(f"backtest config not found: {path}")
    try:
        cfg = json.loads(p.read_text(encoding="utf-8"))
    except json.JSONDecodeError as e:
        raise ConfigError(f"config {path} is not valid JSON: {e}") from None
    return cfg, p.resolve().parent


def run_config_file(config_path: str, out: str | None = None) -> tuple[dict, str]:
    """CLI helper: read the config, run, write `backtest_output.json`; returns (payload, output path)."""
    raw, base = load_config_file(config_path)
    payload = run_backtest(raw, base_dir=base)
    cfg_out = raw.get("out") if isinstance(raw, dict) else None
    if out:
        target = Path(out)  # an explicit --out is relative to where the command runs
    elif isinstance(cfg_out, str) and cfg_out:
        target = Path(cfg_out) if Path(cfg_out).is_absolute() else base / cfg_out  # config paths: next to the config
    else:
        target = DEFAULT_OUT
    write_output(payload, target)
    return payload, str(target)
