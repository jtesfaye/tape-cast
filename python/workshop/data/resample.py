"""Timeframe resampling of a normalized 1-minute frame.

Input/Output frames have columns ``time`` (UTC epoch seconds, int64), open,
high, low, close, volume. Aggregation: open=first, high=max, low=min,
close=last, volume=sum; empty bins are dropped.

Bin alignment (all labels are the bin START, as UTC epoch seconds):
  * 1m/5m/15m/1h: clock-aligned in UTC.
  * 4h: aligned to the CME session start, 18:00 America/New_York
    (bins start 18:00, 22:00, 02:00, 06:00, 10:00, 14:00 New York wall time).
    CME futures never trade across the Sunday-2am DST switch, so a bin never
    spans a UTC-offset change in practice.
  * 1D: CME *trading day* beginning 18:00 America/New_York. Bars are labeled
    with the trade date, i.e. the calendar date on which the session ends
    (Sunday 18:00 NY .. Monday 17:00 NY -> Monday), and the bar ``time`` is that
    date at 00:00 UTC. This keeps the label strictly increasing and consistent.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

NY = "America/New_York"
SESSION_START_S = 18 * 3600

TIMEFRAMES = ["1m", "5m", "15m", "1h", "4h", "1D"]
_FIXED_SECONDS = {"1m": 60, "5m": 300, "15m": 900, "1h": 3600}


def check_timeframe(tf: str) -> None:
    if tf == "15s":
        raise ValueError("source data is 1-minute; 15s unavailable")
    if tf not in TIMEFRAMES:
        raise ValueError(f"unsupported timeframe {tf!r}; choose from {TIMEFRAMES}")


def _ny_offset_seconds(t: np.ndarray) -> np.ndarray:
    """UTC offset of America/New_York (seconds, negative) at each epoch second."""
    idx = pd.to_datetime(t, unit="s", utc=True).tz_convert(NY)
    wall = idx.tz_localize(None).astype("datetime64[s]").astype("int64")
    return wall - t


def bin_starts(t: np.ndarray, tf: str) -> np.ndarray:
    t = np.asarray(t, dtype="int64")
    if tf in _FIXED_SECONDS:
        s = _FIXED_SECONDS[tf]
        return t - t % s
    off = _ny_offset_seconds(t)
    if tf == "4h":
        shifted = t + off - SESSION_START_S
        wall_start = shifted - shifted % (4 * 3600) + SESSION_START_S
        return wall_start - off
    if tf == "1D":
        wall = t + off + (24 * 3600 - SESSION_START_S)  # +6h: session end date
        return wall - wall % 86400
    raise ValueError(tf)


def resample(df: pd.DataFrame, tf: str) -> pd.DataFrame:
    check_timeframe(tf)
    cols = ["time", "open", "high", "low", "close", "volume"]
    if df.empty:
        return df[cols].copy()
    key = bin_starts(df["time"].to_numpy(), tf)
    g = df[["open", "high", "low", "close", "volume"]].groupby(key, sort=True)
    out = g.agg(open=("open", "first"), high=("high", "max"), low=("low", "min"),
                close=("close", "last"), volume=("volume", "sum"))
    out.index.name = "time"
    out = out.reset_index()
    out["time"] = out["time"].astype("int64")
    return out[cols]
