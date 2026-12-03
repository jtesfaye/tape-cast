"""Generic .parquet / .csv OHLCV loader -> normalized frame."""
from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd

NORMAL_COLS = ["time", "open", "high", "low", "close", "volume", "symbol"]
_TIME_NAMES = ["time", "timestamp", "datetime", "date", "ts_event", "ts"]


def to_epoch_seconds(values) -> np.ndarray:
    """Convert epoch (s/ms/us/ns), ISO strings or datetimes to int64 UTC seconds.

    Naive datetimes/strings are assumed UTC.
    """
    s = pd.Series(values)
    if pd.api.types.is_datetime64_any_dtype(s):
        dt = pd.to_datetime(s, utc=True)
    elif pd.api.types.is_numeric_dtype(s):
        m = float(np.nanmedian(np.abs(s.to_numpy(dtype="float64"))))
        div = 1 if m < 1e11 else 1e3 if m < 1e14 else 1e6 if m < 1e17 else 1e9
        return np.floor(s.to_numpy(dtype="float64") / div).astype("int64")
    else:
        dt = pd.to_datetime(s, utc=True)
    return (dt - pd.Timestamp(0, tz="UTC")).dt.total_seconds().floordiv(1).astype("int64").to_numpy()


def parse_time_arg(value: str) -> int:
    """CLI helper: epoch number or ISO string -> epoch seconds."""
    try:
        return int(to_epoch_seconds([float(value)])[0])
    except ValueError:
        return int(to_epoch_seconds([value])[0])


def normalize(df: pd.DataFrame) -> pd.DataFrame:
    lower = {str(c).lower(): c for c in df.columns}
    if not any(n in lower for n in _TIME_NAMES) and df.index.name is not None:
        df = df.reset_index()
        lower = {str(c).lower(): c for c in df.columns}
    elif not any(n in lower for n in _TIME_NAMES) and isinstance(df.index, pd.DatetimeIndex):
        df = df.rename_axis("time").reset_index()
        lower = {str(c).lower(): c for c in df.columns}
    tcol = next((lower[n] for n in _TIME_NAMES if n in lower), None)
    if tcol is None:
        raise ValueError(f"no time column found (looked for {_TIME_NAMES}); columns: {list(df.columns)}")
    missing = [c for c in ("open", "high", "low", "close") if c not in lower]
    if missing:
        raise ValueError(f"missing columns: {missing}; columns: {list(df.columns)}")
    out = pd.DataFrame({"time": to_epoch_seconds(df[tcol])})
    for c in ("open", "high", "low", "close"):
        out[c] = pd.to_numeric(df[lower[c]], errors="coerce").astype("float64").to_numpy()
    if "volume" in lower:
        v = pd.to_numeric(df[lower["volume"]], errors="coerce").fillna(0).to_numpy()
        out["volume"] = v.astype("int64") if np.all(v == np.floor(v)) else v.astype("float64")
    else:
        out["volume"] = np.zeros(len(out), dtype="int64")
    out["symbol"] = df[lower["symbol"]].astype(str).to_numpy() if "symbol" in lower else ""
    out = out.dropna(subset=["open", "high", "low", "close"])
    out = out[(out[["open", "high", "low", "close"]] > 0).all(axis=1)]
    out = out.sort_values("time", kind="stable").drop_duplicates("time", keep="last")
    return out[NORMAL_COLS].reset_index(drop=True)


def load_generic(path: str | Path) -> pd.DataFrame:
    p = Path(path)
    ext = p.suffix.lower()
    if ext == ".parquet":
        df = pd.read_parquet(p)
    elif ext == ".csv":
        df = pd.read_csv(p)
    else:
        raise ValueError(f"unsupported file type {ext!r} (expected .parquet or .csv)")
    return normalize(df)
