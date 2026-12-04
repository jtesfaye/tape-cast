"""High-level dataset access used by the CLI: info() and load()."""
from __future__ import annotations

import time
from pathlib import Path

import pandas as pd

from . import cache as _cache
from . import databento_loader as dbl
from .generic_loader import load_generic
from .resample import TIMEFRAMES, check_timeframe, resample

BAR_COLS = ["time", "open", "high", "low", "close", "volume"]
# default lookback (days, relative to the dataset's last bar); None = full history
DEFAULT_WINDOW_DAYS = {"1m": 30, "5m": 120, "15m": 365, "1h": None, "4h": None, "1D": None}
DEFAULT_MAX_BARS = 300_000


class Dataset:
    def __init__(self, source: str | Path, workers: int | None = None):
        self.source = Path(source)
        self.workers = workers
        self._mem: pd.DataFrame | None = None
        self.built = False
        self.offline = False
        if not self.source.exists():
            # Source (e.g. external drive) not mounted: fall back to an existing,
            # complete cache for exactly this path. Read-only; nothing is rebuilt.
            cd = _cache.find_source_cache_dir("databento", self.source)
            idx = _cache.read_index(cd) if cd else None
            if cd and idx and idx.get("combined") and (cd / "continuous_1m.parquet").exists():
                self.is_databento, self.offline = True, True
                self.cache_dir, self.index = cd, idx
                self.combined_path, self.combined_meta = cd / "continuous_1m.parquet", idx["combined"]
                return
            raise FileNotFoundError(f"source not found: {source}")
        self.is_databento = dbl.is_databento_dir(self.source)
        if self.source.is_dir() and not self.is_databento:
            raise ValueError(f"directory {source} contains no Databento ohlcv-1m .dbn.zst files")
        if self.is_databento:
            (self.cache_dir, self.index, self.combined_path,
             self.combined_meta, self.built) = dbl.ensure_continuous(self.source, workers)
        else:
            self._mem = load_generic(self.source)

    # ---- info ----
    def info(self) -> dict:
        if self.is_databento:
            m = self.combined_meta
            degraded = dbl.read_condition(self.source)
            return {
                "source": str(self.source), "kind": "databento",
                "first_time": m["first_time"], "last_time": m["last_time"],
                "bar_count_1m": m["rows"],
                "degraded_count": len(degraded), "degraded_dates": degraded,
                "roll_dates": m["rolls"],
                "available_timeframes": TIMEFRAMES,
            }
        df = self._mem
        return {
            "source": str(self.source), "kind": "file",
            "first_time": int(df["time"].iloc[0]) if len(df) else None,
            "last_time": int(df["time"].iloc[-1]) if len(df) else None,
            "bar_count_1m": int(len(df)),
            "degraded_count": 0, "degraded_dates": [], "roll_dates": [],
            "available_timeframes": TIMEFRAMES,
        }

    # ---- load ----
    def _tf_path(self, tf: str) -> tuple[Path, dict, bool]:
        """Databento: (parquet path, meta{first_time,last_time,rows}, cache_hit)."""
        if tf == "1m":
            return self.combined_path, self.combined_meta, not self.built
        p = self.cache_dir / "resampled" / f"{tf}.parquet"
        meta = self.index["resampled"].get(tf)
        if meta and meta.get("sig") == self.combined_meta["sig"] and p.exists():
            return p, meta, not self.built
        df = pd.read_parquet(self.combined_path, columns=BAR_COLS)
        out = resample(df, tf)
        _cache.atomic_write_parquet(out, p)
        meta = {"sig": self.combined_meta["sig"], "rows": int(len(out)),
                "first_time": int(out["time"].iloc[0]) if len(out) else None,
                "last_time": int(out["time"].iloc[-1]) if len(out) else None}
        self.index["resampled"][tf] = meta
        _cache.write_index(self.cache_dir, self.index)
        return p, meta, False

    def load(self, timeframe: str, start: int | None = None, end: int | None = None,
             max_bars: int = DEFAULT_MAX_BARS) -> tuple[pd.DataFrame, dict]:
        t0 = time.perf_counter()
        check_timeframe(timeframe)
        if self.is_databento:
            path, meta, cache_hit = self._tf_path(timeframe)
            total, last = meta["rows"], meta["last_time"]
        else:
            full = resample(self._mem, timeframe)
            total, last = len(full), (int(full["time"].iloc[-1]) if len(full) else None)
            cache_hit = False
        days = DEFAULT_WINDOW_DAYS[timeframe]
        eff_start = start
        if start is None and days is not None and last is not None:
            eff_start = last - days * 86400
        if self.is_databento:
            filters = []
            if eff_start is not None:
                filters.append(("time", ">=", eff_start))
            if end is not None:
                filters.append(("time", "<=", end))
            bars = pd.read_parquet(path, columns=BAR_COLS, filters=filters or None)
        else:
            bars = full
            if eff_start is not None:
                bars = bars[bars["time"] >= eff_start]
            if end is not None:
                bars = bars[bars["time"] <= end]
        truncated = len(bars) > max_bars
        if truncated:
            bars = bars.iloc[-max_bars:]
        bars = bars.reset_index(drop=True)
        first_t = int(bars["time"].iloc[0]) if len(bars) else None
        last_t = int(bars["time"].iloc[-1]) if len(bars) else None
        meta_out = {
            "source": str(self.source), "timeframe": timeframe,
            "start": eff_start, "end": end,
            "bar_count": int(len(bars)), "total_bars_available": int(total),
            "first_time": first_t, "last_time": last_t,
            "truncated": bool(truncated), "cache_hit": bool(cache_hit),
            "elapsed_ms": int((time.perf_counter() - t0) * 1000),
            "window_days": round((last_t - first_t) / 86400, 2) if len(bars) else 0,
        }
        return bars, meta_out
