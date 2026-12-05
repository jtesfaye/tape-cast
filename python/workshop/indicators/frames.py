"""Cache of loaded bar frames for the persistent indicator worker.

Key = (source, timeframe, start, end, max_bars, signature of the cache files). The signature is
cheap (a few `stat` calls, no drive scan), so repeated runs on the same bars skip loading
entirely, while any rebuild of the parquet cache (new data, another process loading a new
timeframe) changes the key and forces a fresh load.
"""
from __future__ import annotations

import time
from collections import OrderedDict
from pathlib import Path

import pandas as pd

from ..data import cache as _cache
from .runner import load_frame


def _stat(p: Path) -> tuple[int, int] | None:
    try:
        st = p.stat()
    except OSError:
        return None
    return (st.st_mtime_ns, st.st_size)


def source_signature(source: str, timeframe: str) -> tuple | None:
    """Identity of the files the bars come from; None = not cacheable."""
    cd = _cache.find_source_cache_dir("databento", source)
    if cd is not None:
        files = [cd / "continuous_1m.parquet"]
        if timeframe != "1m":
            files.append(cd / "resampled" / f"{timeframe}.parquet")
        return tuple(_stat(f) for f in files)
    p = Path(source)
    if p.is_file():  # generic .parquet / .csv
        return (_stat(p),)
    return None


def roll_boundaries(source: str) -> list[int]:
    """Epoch seconds (UTC midnight) of each contract roll in a Databento dataset's continuous series.

    The front month is chosen per daily file, so the roll happens at the UTC-day boundary of the roll date recorded in
    the cache index. Generic .parquet/.csv sources have no roll information (empty list).
    """
    from datetime import datetime, timezone

    cd = _cache.find_source_cache_dir("databento", source)
    if cd is None:
        return []
    rolls = (_cache.read_index(cd).get("combined") or {}).get("rolls") or []
    return [int(datetime.strptime(r[0], "%Y-%m-%d").replace(tzinfo=timezone.utc).timestamp()) for r in rolls]


class FrameCache:
    def __init__(self, maxsize: int = 4):
        self.maxsize = maxsize
        self._d: OrderedDict[tuple, tuple[pd.DataFrame, dict]] = OrderedDict()

    def get(self, source: str, timeframe: str, start: int | None, end: int | None,
            max_bars: int) -> tuple[pd.DataFrame, dict, int, bool]:
        """-> (frame, load meta, load_ms, cache_hit). load_ms is 0 on a hit. The frame is shared:
        callers must hand scripts a copy."""
        base = (source, timeframe, start, end, max_bars)
        sig = source_signature(source, timeframe)
        if sig is not None and (base + (sig,)) in self._d:
            key = base + (sig,)
            self._d.move_to_end(key)
            df, meta = self._d[key]
            return df, meta, 0, True
        t0 = time.perf_counter()
        df, meta = load_frame(source, timeframe, start, end, max_bars)
        load_ms = int(round((time.perf_counter() - t0) * 1000))
        sig = source_signature(source, timeframe)  # e.g. the resampled file may only exist now
        if sig is not None:
            self._d[base + (sig,)] = (df, meta)
            while len(self._d) > self.maxsize:
                self._d.popitem(last=False)
        return df, meta, load_ms, False
