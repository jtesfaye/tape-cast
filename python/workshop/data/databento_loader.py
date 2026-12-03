"""Databento DBN (ohlcv-1m, one file per UTC day) -> continuous front-month 1m series.

Continuous front-month: for each daily file, spreads (symbol contains '-') are
dropped, and the outright contract with the highest total volume that day is
kept. Prices are RAW (not back-adjusted), so there are price gaps at rolls.
"""
from __future__ import annotations

import json
import re
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import pandas as pd

from . import cache as _cache

FILE_RE = re.compile(r"^glbx-mdp3-(\d{8})\.ohlcv-1m\.dbn\.zst$")
COLS = ["time", "open", "high", "low", "close", "volume", "symbol"]


def is_databento_dir(path: str | Path) -> bool:
    p = Path(path)
    return p.is_dir() and any(FILE_RE.match(n) for n in _names(p))


def _names(d: Path) -> list[str]:
    import os
    return [n for n in os.listdir(d) if not n.startswith("._")]


def scan_days(source: str | Path) -> dict[str, dict]:
    """{YYYYMMDD: {name,size,mtime_ns}} for valid files (skips '._*')."""
    d = Path(source)
    out: dict[str, dict] = {}
    for n in sorted(_names(d)):
        m = FILE_RE.match(n)
        if not m:
            continue
        st = (d / n).stat()
        out[m.group(1)] = {"name": n, "size": st.st_size, "mtime_ns": st.st_mtime_ns}
    return out


def select_front_month(df: pd.DataFrame) -> pd.DataFrame:
    """Pure helper: df has symbol/open/high/low/close/volume (+ time).

    Drops spreads and non-positive prices, then keeps only the outright with the
    highest total volume.
    """
    df = df[~df["symbol"].astype(str).str.contains("-", regex=False)]
    df = df[(df[["open", "high", "low", "close"]] > 0).all(axis=1)]
    if df.empty:
        return df
    top = df.groupby("symbol")["volume"].sum().idxmax()
    return df[df["symbol"] == top]


def read_day(path: str | Path) -> pd.DataFrame:
    import databento as db

    raw = db.DBNStore.from_file(str(path)).to_df(price_type="float", pretty_ts=True, map_symbols=True)
    if raw.empty:
        return pd.DataFrame({c: [] for c in COLS})
    ts = raw.index.to_series()
    t = ((ts - pd.Timestamp(0, tz="UTC")).dt.total_seconds() // 1).astype("int64").to_numpy()
    df = pd.DataFrame({
        "time": t,
        "open": raw["open"].to_numpy("float64"),
        "high": raw["high"].to_numpy("float64"),
        "low": raw["low"].to_numpy("float64"),
        "close": raw["close"].to_numpy("float64"),
        "volume": raw["volume"].to_numpy("int64"),
        "symbol": raw["symbol"].astype(str).to_numpy(),
    })
    df = select_front_month(df)
    return df.sort_values("time", kind="stable").drop_duplicates("time", keep="last")[COLS].reset_index(drop=True)


def _process_file(args: tuple) -> dict:
    day, src_dir, name, size, mtime_ns, cache_dir = args
    df = read_day(Path(src_dir) / name)
    _cache.atomic_write_parquet(df, Path(cache_dir) / "days" / f"{day}.parquet")
    sym = str(df["symbol"].iloc[0]) if len(df) else ""
    return {"day": day, "entry": {"name": name, "size": size, "mtime_ns": mtime_ns,
                                  "rows": int(len(df)), "symbol": sym}}


def _log_progress(done: int, total: int) -> None:
    print(f"PROGRESS {done}/{total}", file=sys.stderr, flush=True)


def build_days(source: str | Path, cache_dir: Path, index: dict, days: dict[str, dict],
               workers: int | None = None) -> int:
    """Build per-day parquet for stale/missing days. Returns number built."""
    import os
    todo = []
    for day, f in days.items():
        e = index["days"].get(day)
        ok = (e and e["name"] == f["name"] and e["size"] == f["size"] and e["mtime_ns"] == f["mtime_ns"]
              and (cache_dir / "days" / f"{day}.parquet").exists())
        if not ok:
            todo.append((day, str(source), f["name"], f["size"], f["mtime_ns"], str(cache_dir)))
    if not todo:
        return 0
    total = len(todo)
    workers = workers or int(os.environ.get("WORKSHOP_WORKERS", 0)) or min(8, os.cpu_count() or 2)
    done = 0
    _log_progress(0, total)
    if workers <= 1 or total < 4:
        results = map(_process_file, todo)
        for r in results:
            index["days"][r["day"]] = r["entry"]
            done += 1
            if done % 10 == 0 or done == total:
                _log_progress(done, total)
    else:
        with ProcessPoolExecutor(max_workers=workers) as ex:
            for r in ex.map(_process_file, todo, chunksize=4):
                index["days"][r["day"]] = r["entry"]
                done += 1
                if done % 10 == 0 or done == total:
                    _log_progress(done, total)
    # drop index entries for files that vanished
    for gone in set(index["days"]) - set(days):
        del index["days"][gone]
    return total


def day_set_signature(days: dict[str, dict]) -> str:
    import hashlib
    h = hashlib.sha1()
    for d in sorted(days):
        f = days[d]
        h.update(f"{d}|{f['size']}|{f['mtime_ns']};".encode())
    return h.hexdigest()


def compute_rolls(index: dict, days: dict[str, dict]) -> list[list[str]]:
    rolls, prev = [], None
    for d in sorted(days):
        e = index["days"].get(d)
        if not e or not e["symbol"]:
            continue
        if prev is not None and e["symbol"] != prev:
            rolls.append([f"{d[:4]}-{d[4:6]}-{d[6:]}", prev, e["symbol"]])
        prev = e["symbol"]
    return rolls


def build_combined(cache_dir: Path, index: dict, days: dict[str, dict]) -> dict:
    parts = []
    for d in sorted(days):
        if index["days"][d]["rows"]:
            parts.append(pd.read_parquet(cache_dir / "days" / f"{d}.parquet"))
    df = pd.concat(parts, ignore_index=True) if parts else pd.DataFrame({c: [] for c in COLS})
    # later file wins on overlapping timestamps
    df = df.sort_values("time", kind="stable").drop_duplicates("time", keep="last").reset_index(drop=True)
    _cache.atomic_write_parquet(df, cache_dir / "continuous_1m.parquet")
    return {
        "sig": day_set_signature(days),
        "rows": int(len(df)),
        "first_time": int(df["time"].iloc[0]) if len(df) else None,
        "last_time": int(df["time"].iloc[-1]) if len(df) else None,
        "rolls": compute_rolls(index, days),
    }


def read_condition(source: str | Path) -> list[str]:
    """Degraded dates (YYYY-MM-DD) from condition.json (bars are kept regardless)."""
    p = Path(source) / "condition.json"
    if not p.exists():
        return []
    try:
        data = json.loads(p.read_text())
    except Exception:
        return []
    return sorted(r["date"] for r in data if r.get("condition") == "degraded")


def ensure_continuous(source: str | Path, workers: int | None = None) -> tuple[Path, dict, Path, dict, bool]:
    """Make sure per-day + combined caches are current.

    Returns (cache_dir, index, combined_path, combined_meta, built_anything).
    """
    cache_dir = _cache.source_cache_dir("databento", source)
    index = _cache.read_index(cache_dir)
    days = scan_days(source)
    if not days:
        raise ValueError(f"no Databento ohlcv-1m files found in {source}")
    built_days = build_days(source, cache_dir, index, days, workers)
    sig = day_set_signature(days)
    combined = cache_dir / "continuous_1m.parquet"
    rebuilt = False
    if not (index.get("combined") and index["combined"].get("sig") == sig and combined.exists()):
        index["combined"] = build_combined(cache_dir, index, days)
        index["resampled"] = {}
        rebuilt = True
    if built_days or rebuilt:
        _cache.write_index(cache_dir, index)
    return cache_dir, index, combined, index["combined"], bool(built_days or rebuilt)
