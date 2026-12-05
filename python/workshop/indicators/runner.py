"""Indicator runner: run / describe user indicator scripts.

A script defines ``PARAMS`` (dict, optional) and ``compute(df, params) -> overlays``
(see ``indicators/README.md``). ``df`` has a UTC ``DatetimeIndex`` and columns
open, high, low, close, volume plus integer ``time`` (epoch seconds) -- exactly the
bars ``workshop.cli load`` produces for the same source/timeframe/window.

Error policy: anything wrong *in the script or its output* (syntax error, exception,
bad return value, bad parameter values) is written to ``meta.error`` as a full
traceback, with empty overlays, and the process exits 0 so the app can show it.
Runner/internal failures (bad CLI args, unreadable script path, missing dataset)
raise and the CLI exits non-zero.
"""
from __future__ import annotations

import contextlib
import importlib
import json
import os
import sys
import time
import traceback
import types
import uuid
from pathlib import Path
from typing import Any

import pandas as pd

from .overlays import OverlayError, empty_overlays, normalize_overlays  # noqa: F401
from .params import ParamError, effective_params, parse_params


class ScriptError(Exception):
    """Script is structurally unusable (e.g. no compute())."""


# ---------- script loading ----------

def _forget_helper_modules(before: set[str], script_dir: Path) -> None:
    """Drop modules the script imported from its own folder (helper files), so that in a long-lived
    worker an edit to a helper is picked up by the next run, just like an edit to the script."""
    root = str(script_dir.resolve()) + os.sep
    for modname in set(sys.modules) - before:
        f = getattr(sys.modules.get(modname), "__file__", None)
        if f and str(Path(f).resolve()).startswith(root):
            sys.modules.pop(modname, None)


@contextlib.contextmanager
def loaded_script(path: str | Path):
    """Execute the script source fresh under a unique module name.

    The source is compiled directly (no importlib bytecode cache), so edits are
    always picked up, even within the same second. The script's directory is put
    on ``sys.path`` so it can import sibling helper files.
    """
    p = Path(path)
    if not p.is_file():
        raise FileNotFoundError(f"indicator script not found: {path}")
    source = p.read_text(encoding="utf-8")
    name = f"_workshop_indicator_{uuid.uuid4().hex}"
    mod = types.ModuleType(name)
    mod.__file__ = str(p)
    sys.modules[name] = mod
    sys.path.insert(0, str(p.parent))
    importlib.invalidate_caches()
    before = set(sys.modules)
    try:
        code = compile(source, str(p), "exec")  # SyntaxError -> script error
        with contextlib.redirect_stdout(sys.stderr):  # keep stdout clean for the status line
            exec(code, mod.__dict__)
        yield mod
    finally:
        with contextlib.suppress(ValueError):
            sys.path.remove(str(p.parent))
        sys.modules.pop(name, None)
        _forget_helper_modules(before, p.parent)


# ---------- describe ----------

def _is_strategy_module(mod) -> bool:
    """True if the script defines a backtesting.Strategy (only imports backtesting when there is no compute())."""
    from ..backtest.engine import has_strategy

    return has_strategy(mod)



def describe(script: str | Path) -> dict:
    out: dict[str, Any] = {"script_name": Path(script).name, "params": [], "error": None}
    if not Path(script).is_file():
        raise FileNotFoundError(f"indicator script not found: {script}")
    try:
        with loaded_script(script) as mod:
            out["params"] = [s.to_dict() for s in parse_params(getattr(mod, "PARAMS", None))]
            if not callable(getattr(mod, "compute", None)) and not _is_strategy_module(mod):
                raise ScriptError(
                    "script must define compute(df, params) (indicator) or a backtesting.Strategy subclass (strategy)")
    except (Exception, SystemExit):
        out["error"] = traceback.format_exc()
        out["params"] = []
    return out


# ---------- data ----------

def bars_to_frame(bars: pd.DataFrame) -> pd.DataFrame:
    """Loader bars -> DataFrame with UTC DatetimeIndex + open/high/low/close/volume/time."""
    df = bars[["open", "high", "low", "close", "volume", "time"]].copy()
    epoch = pd.Timestamp(0, tz="UTC")
    df.index = pd.DatetimeIndex(epoch + pd.to_timedelta(df["time"].to_numpy(), unit="s"), name="datetime")
    return df


def load_frame(source: str, timeframe: str, start: int | None, end: int | None,
               max_bars: int) -> tuple[pd.DataFrame, dict]:
    from ..data.dataset import Dataset

    ds = Dataset(source)
    bars, meta = ds.load(timeframe, start, end, max_bars)
    return bars_to_frame(bars), meta


def price_decimals(close: Any) -> int:
    """Decimals worth keeping in output values: the data's own price precision + 2 guard digits (2..6).

    NQ (0.25 ticks) -> 4; FX with 5 decimals -> 6. Keeps payloads compact without visible loss.
    """
    import numpy as np

    arr = np.asarray(close, dtype="float64")
    arr = arr[np.isfinite(arr)]
    if arr.size == 0:
        return 4
    sample = arr[:: max(1, arr.size // 500)]
    for d in range(0, 7):
        if np.all(np.abs(sample - np.round(sample, d)) < 1e-9):
            return min(6, max(2, d + 2))
    return 6


# ---------- run ----------

def run_on_frame(script: str | Path, df: pd.DataFrame, timeframe: str, overrides: dict | None, *,
                 load_ms: int = 0, t_total: float | None = None) -> dict:
    """Run a script on an already loaded frame. Never raises for script errors (they go to meta.error)."""
    if t_total is None:
        t_total = time.perf_counter()
    if not Path(script).is_file():
        raise FileNotFoundError(f"indicator script not found: {script}")
    meta: dict[str, Any] = {
        "script_name": Path(script).name, "execution_ms": 0, "error": None,
        "load_ms": load_ms, "total_ms": 0, "bar_count": int(len(df)),
        "timeframe": timeframe, "params": {}, "params_schema": [],
    }
    overlays = empty_overlays()
    try:
        with loaded_script(script) as mod:
            specs = parse_params(getattr(mod, "PARAMS", None))
            meta["params_schema"] = [s.to_dict() for s in specs]  # same shape as `describe`
            params = effective_params(specs, overrides)
            meta["params"] = params
            compute = getattr(mod, "compute", None)
            if not callable(compute):
                raise ScriptError("script must define compute(df, params)")
            t1 = time.perf_counter()
            try:
                with contextlib.redirect_stdout(sys.stderr):
                    result = compute(df, params)
            finally:
                meta["execution_ms"] = int(round((time.perf_counter() - t1) * 1000))
            overlays = normalize_overlays(result, decimals=price_decimals(df["close"].to_numpy()))
    except (Exception, SystemExit):
        meta["error"] = traceback.format_exc()
        overlays = empty_overlays()
    meta["total_ms"] = int(round((time.perf_counter() - t_total) * 1000))
    return {"meta": meta, "overlays": overlays}


def run_indicator(script: str | Path, source: str, timeframe: str = "1m", *,
                  start: int | None = None, end: int | None = None, max_bars: int = 300_000,
                  overrides: dict | None = None) -> dict:
    """One-shot: load bars (same code as `load`) and run a script on them."""
    t_total = time.perf_counter()
    t0 = time.perf_counter()
    df, _ = load_frame(source, timeframe, start, end, max_bars)  # internal failure -> raises
    load_ms = int(round((time.perf_counter() - t0) * 1000))
    return run_on_frame(script, df, timeframe, overrides, load_ms=load_ms, t_total=t_total)


def dumps_payload(payload: dict) -> str:
    """Strict, compact JSON. If something non-finite slipped through, report it as a script error."""
    try:
        return json.dumps(payload, allow_nan=False, separators=(",", ":"))
    except ValueError:
        payload["overlays"] = empty_overlays()  # in place: callers report from the same dict
        payload["meta"]["error"] = "Indicator output is not valid strict JSON:\n" + traceback.format_exc()
        return json.dumps(payload, allow_nan=False, separators=(",", ":"))


def write_output(payload: dict, out: str | Path) -> None:
    p = Path(out)
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_name(f".{p.name}.{uuid.uuid4().hex}.tmp")
    tmp.write_text(dumps_payload(payload))
    os.replace(tmp, p)


def parse_overrides(params_json: str | None, params_file: str | None) -> dict:
    """CLI helper; bad JSON is an argument error (raises)."""
    if params_json and params_file:
        raise ValueError("use only one of --params-json / --params-file")
    raw = None
    if params_json:
        raw = params_json
    elif params_file:
        raw = Path(params_file).read_text(encoding="utf-8")
    if raw is None or not raw.strip():
        return {}
    val = json.loads(raw)
    if not isinstance(val, dict):
        raise ValueError("params must be a JSON object")
    return val
