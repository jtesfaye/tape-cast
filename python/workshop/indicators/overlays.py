"""Normalize whatever a script's compute() returns into SPEC 4.1 ``overlays``.

Scripts may return plain dicts/lists, pandas Series (for line data), pd.Timestamp / int
epoch-seconds for times. Output is strict JSON-safe: ints/floats only, no NaN/inf,
times as integer epoch seconds, line data strictly increasing in time.
"""
from __future__ import annotations

import math
import re
from datetime import datetime
from typing import Any

import numpy as np
import pandas as pd

CATEGORIES = ("lines", "zones", "horizontal_levels", "markers")
LINE_STYLES = ("solid", "dashed", "dotted")
POSITIONS = ("aboveBar", "belowBar", "inBar")
SHAPES = ("arrowUp", "arrowDown", "circle", "square")
_EPOCH = pd.Timestamp(0, tz="UTC")
_MS_THRESHOLD = 100_000_000_000  # > year 5138 in seconds: surely milliseconds

_COLOR_RE = re.compile(
    r"^(#([0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})"
    r"|(rgb|rgba|hsl|hsla)\(\s*[-+0-9.%,\s/]+\)"
    r"|[a-zA-Z]+)$"
)
_DEFAULT_FILL = "rgba(59, 130, 246, 0.18)"
_DEFAULT_BORDER = "rgba(59, 130, 246, 0.6)"


class OverlayError(ValueError):
    """The script returned something that does not match the indicator output contract."""


def empty_overlays() -> dict:
    return {c: [] for c in CATEGORIES}


# ---------- scalars ----------

def to_epoch(t: Any, where: str) -> int:
    if isinstance(t, (pd.Timestamp, datetime, np.datetime64)):
        ts = pd.Timestamp(t)
        if ts is pd.NaT or pd.isna(ts):
            raise OverlayError(f"{where}: time is NaT")
        ts = ts.tz_localize("UTC") if ts.tzinfo is None else ts.tz_convert("UTC")
        return int((ts - _EPOCH) // pd.Timedelta(seconds=1))
    if isinstance(t, (bool, np.bool_)):
        raise OverlayError(f"{where}: time must be a Timestamp or epoch seconds, got bool")
    if isinstance(t, (int, np.integer, float, np.floating)):
        if not math.isfinite(float(t)):
            raise OverlayError(f"{where}: time is not finite ({t!r})")
        v = int(t)
        if v < 0 or v > _MS_THRESHOLD:
            raise OverlayError(f"{where}: time {v} is not epoch SECONDS (milliseconds? pass seconds or a Timestamp)")
        return v
    raise OverlayError(f"{where}: time must be a pd.Timestamp or integer epoch seconds, got {type(t).__name__}")


def to_number(v: Any, where: str, decimals: int = 6) -> float:
    if isinstance(v, (bool, np.bool_)) or not isinstance(v, (int, float, np.integer, np.floating)):
        raise OverlayError(f"{where}: expected a number, got {v!r} ({type(v).__name__})")
    f = float(v)
    if not math.isfinite(f):
        raise OverlayError(f"{where}: number is NaN/inf")
    return round(f, decimals)


def check_color(c: Any, where: str) -> str:
    if not isinstance(c, str) or not _COLOR_RE.match(c.strip()):
        raise OverlayError(f"{where}: invalid color {c!r} (use #rrggbb, rgb()/rgba(), hsl() or a CSS color name)")
    return c.strip()


def _choice(v: Any, allowed: tuple, where: str) -> str:
    if v not in allowed:
        raise OverlayError(f"{where}: {v!r} is not one of {list(allowed)}")
    return v


def _str(v: Any, where: str, default: str = "") -> str:
    if v is None:
        return default
    if not isinstance(v, str):
        raise OverlayError(f"{where}: expected a string, got {type(v).__name__}")
    return v


def _require(d: dict, keys: tuple, where: str) -> None:
    missing = [k for k in keys if k not in d]
    if missing:
        raise OverlayError(f"{where}: missing required key(s) {missing}")


def _check_keys(d: dict, allowed: set, where: str) -> None:
    extra = set(d) - allowed
    if extra:
        raise OverlayError(f"{where}: unknown key(s) {sorted(extra)}; allowed: {sorted(allowed)}")


# ---------- line data ----------

def _series_points(s: pd.Series, where: str, decimals: int = 6) -> list[dict]:
    idx = s.index
    if isinstance(idx, pd.DatetimeIndex):
        idx = idx.tz_localize("UTC") if idx.tz is None else idx.tz_convert("UTC")
        times = np.asarray((idx - _EPOCH) // pd.Timedelta(seconds=1), dtype="int64")
    elif pd.api.types.is_numeric_dtype(idx):
        raw = np.asarray(idx, dtype="float64")
        ok = np.isfinite(raw)
        if ok.any() and (raw[ok].max() > _MS_THRESHOLD or raw[ok].min() < 0):
            raise OverlayError(f"{where}: numeric index is not epoch SECONDS (use a DatetimeIndex or df['time'])")
        times = np.where(ok, raw, 0).astype("int64")
        s = s[ok]
        times = times[ok]
    else:
        raise OverlayError(f"{where}: Series index must be a DatetimeIndex or epoch seconds, got {idx.dtype}")
    try:
        vals = np.asarray(s.to_numpy(dtype="float64", na_value=np.nan))
    except (TypeError, ValueError) as e:
        raise OverlayError(f"{where}: Series values must be numeric ({e})") from None
    keep = np.isfinite(vals)  # drops NaN and +-inf
    times, vals = times[keep], np.round(vals[keep], decimals)
    return _finish_points(times, vals)


def _finish_points(times: np.ndarray, vals: np.ndarray) -> list[dict]:
    if len(times) == 0:
        return []
    order = np.argsort(times, kind="stable")
    times, vals = times[order], vals[order]
    last = np.append(times[1:] != times[:-1], True)  # duplicate times: last one wins
    times, vals = times[last], vals[last]
    return [{"time": t, "value": v} for t, v in zip(times.tolist(), vals.tolist())]


def _points(data: Any, where: str, decimals: int = 6) -> list[dict]:
    if isinstance(data, pd.Series):
        return _series_points(data, where, decimals)
    if isinstance(data, (list, tuple)):
        times: list[int] = []
        vals: list[float] = []
        for i, p in enumerate(data):
            w = f"{where}[{i}]"
            if isinstance(p, dict):
                _require(p, ("time", "value"), w)
                t, v = p["time"], p["value"]
            elif isinstance(p, (list, tuple)) and len(p) == 2:
                t, v = p
            else:
                raise OverlayError(f"{w}: expected {{'time':..,'value':..}} or (time, value), got {type(p).__name__}")
            if v is None or (isinstance(v, float) and not math.isfinite(v)):
                continue  # gaps are dropped, like NaN in a Series
            times.append(to_epoch(t, w))
            vals.append(to_number(v, w + ".value", decimals))
        return _finish_points(np.asarray(times, dtype="int64"), np.asarray(vals, dtype="float64"))
    raise OverlayError(f"{where}: data must be a pandas Series or a list of {{time, value}}, got {type(data).__name__}")


# ---------- categories ----------

def _norm_lines(items: list, out_ids: set, decimals: int = 6) -> list[dict]:
    res = []
    for i, it in enumerate(items):
        w = f"lines[{i}]"
        if not isinstance(it, dict):
            raise OverlayError(f"{w}: expected a dict, got {type(it).__name__}")
        _check_keys(it, {"id", "name", "color", "lineWidth", "pane", "data", "lineStyle"}, w)
        _require(it, ("data",), w)
        lid = _str(it.get("id"), w + ".id", f"line_{i}") or f"line_{i}"
        if lid in out_ids:
            raise OverlayError(f"{w}: duplicate id {lid!r}")
        out_ids.add(lid)
        lw = it.get("lineWidth", 2)
        if isinstance(lw, bool) or not isinstance(lw, (int, np.integer)) or not 1 <= int(lw) <= 4:
            raise OverlayError(f"{w}.lineWidth: must be an integer 1-4, got {lw!r}")
        pane = _str(it.get("pane"), w + ".pane", "main") or "main"
        line = {
            "id": lid,
            "name": _str(it.get("name"), w + ".name", lid),
            "color": check_color(it.get("color", "#3b82f6"), w + ".color"),
            "lineWidth": int(lw),
            "pane": pane,
            "data": _points(it["data"], w + ".data", decimals),
        }
        if it.get("lineStyle") is not None:  # optional extension (not in spec 4.1)
            line["lineStyle"] = _choice(it["lineStyle"], LINE_STYLES, w + ".lineStyle")
        res.append(line)
    return res


def _norm_zones(items: list, decimals: int = 6) -> list[dict]:
    res, ids = [], set()
    for i, it in enumerate(items):
        w = f"zones[{i}]"
        if not isinstance(it, dict):
            raise OverlayError(f"{w}: expected a dict, got {type(it).__name__}")
        _check_keys(it, {"id", "label", "startTime", "endTime", "topPrice", "bottomPrice", "fillColor", "borderColor"}, w)
        _require(it, ("startTime", "endTime", "topPrice", "bottomPrice"), w)
        zid = _str(it.get("id"), w + ".id", f"zone_{i}") or f"zone_{i}"
        if zid in ids:
            raise OverlayError(f"{w}: duplicate id {zid!r}")
        ids.add(zid)
        start, end = to_epoch(it["startTime"], w + ".startTime"), to_epoch(it["endTime"], w + ".endTime")
        if end < start:
            raise OverlayError(f"{w}: endTime {end} is before startTime {start}")
        a = to_number(it["topPrice"], w + ".topPrice", decimals)
        b = to_number(it["bottomPrice"], w + ".bottomPrice", decimals)
        res.append({
            "id": zid, "label": _str(it.get("label"), w + ".label"),
            "startTime": start, "endTime": end,
            "topPrice": max(a, b), "bottomPrice": min(a, b),
            "fillColor": check_color(it.get("fillColor", _DEFAULT_FILL), w + ".fillColor"),
            "borderColor": check_color(it.get("borderColor", _DEFAULT_BORDER), w + ".borderColor"),
        })
    return res


def _norm_levels(items: list, decimals: int = 6) -> list[dict]:
    res, ids = [], set()
    for i, it in enumerate(items):
        w = f"horizontal_levels[{i}]"
        if not isinstance(it, dict):
            raise OverlayError(f"{w}: expected a dict, got {type(it).__name__}")
        _check_keys(it, {"id", "label", "price", "startTime", "endTime", "color", "lineStyle"}, w)
        _require(it, ("price", "startTime"), w)
        lid = _str(it.get("id"), w + ".id", f"level_{i}") or f"level_{i}"
        if lid in ids:
            raise OverlayError(f"{w}: duplicate id {lid!r}")
        ids.add(lid)
        start = to_epoch(it["startTime"], w + ".startTime")
        end = None if it.get("endTime") is None else to_epoch(it["endTime"], w + ".endTime")
        if end is not None and end < start:
            raise OverlayError(f"{w}: endTime {end} is before startTime {start}")
        res.append({
            "id": lid, "label": _str(it.get("label"), w + ".label"),
            "price": to_number(it["price"], w + ".price", decimals),
            "startTime": start, "endTime": end,
            "color": check_color(it.get("color", "#f59e0b"), w + ".color"),
            "lineStyle": _choice(it.get("lineStyle", "solid"), LINE_STYLES, w + ".lineStyle"),
        })
    return res


def _norm_markers(items: list) -> list[dict]:
    res = []
    for i, it in enumerate(items):
        w = f"markers[{i}]"
        if not isinstance(it, dict):
            raise OverlayError(f"{w}: expected a dict, got {type(it).__name__}")
        _check_keys(it, {"time", "position", "shape", "color", "text"}, w)
        _require(it, ("time",), w)
        res.append({
            "time": to_epoch(it["time"], w + ".time"),
            "position": _choice(it.get("position", "aboveBar"), POSITIONS, w + ".position"),
            "shape": _choice(it.get("shape", "circle"), SHAPES, w + ".shape"),
            "color": check_color(it.get("color", "#f59e0b"), w + ".color"),
            "text": _str(it.get("text"), w + ".text"),
        })
    res.sort(key=lambda m: m["time"])
    return res


def normalize_overlays(result: Any, decimals: int = 6) -> dict:
    """compute() return value -> ``{"lines": [...], "zones": [...], "horizontal_levels": [...], "markers": [...]}``."""
    if isinstance(result, dict) and isinstance(result.get("overlays"), dict):
        result = result["overlays"]
    if not isinstance(result, dict):
        raise OverlayError(
            f"compute() must return a dict with keys {list(CATEGORIES)}, got "
            f"{'None (missing return?)' if result is None else type(result).__name__}"
        )
    extra = set(result) - set(CATEGORIES)
    if extra:
        raise OverlayError(f"compute() returned unknown key(s) {sorted(extra)}; allowed: {list(CATEGORIES)}")
    lists: dict[str, list] = {}
    for c in CATEGORIES:
        v = result.get(c)
        if v is None:
            v = []
        if not isinstance(v, (list, tuple)):
            raise OverlayError(f"{c}: expected a list, got {type(v).__name__}")
        lists[c] = list(v)
    return {
        "lines": _norm_lines(lists["lines"], set(), decimals),
        "zones": _norm_zones(lists["zones"], decimals),
        "horizontal_levels": _norm_levels(lists["horizontal_levels"], decimals),
        "markers": _norm_markers(lists["markers"]),
    }
