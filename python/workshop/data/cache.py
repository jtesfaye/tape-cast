"""Project-local parquet cache helpers (never writes next to the source data).

Layout (root = ``<repo>/cache`` or ``$WORKSHOP_CACHE_DIR``)::

    databento/<source-hash>/index.json          per-day keys + combined/resampled meta
    databento/<source-hash>/days/YYYYMMDD.parquet
    databento/<source-hash>/continuous_1m.parquet
    databento/<source-hash>/resampled/<tf>.parquet
"""
from __future__ import annotations

import hashlib
import json
import os
import uuid
from pathlib import Path


def cache_root() -> Path:
    env = os.environ.get("WORKSHOP_CACHE_DIR")
    if env:
        return Path(env)
    # python/workshop/data/cache.py -> repo root is parents[3]
    return Path(__file__).resolve().parents[3] / "cache"


def source_hash(source: str | Path) -> str:
    return hashlib.sha1(str(Path(source).resolve()).encode("utf-8")).hexdigest()[:12]


def source_cache_dir(kind: str, source: str | Path) -> Path:
    d = cache_root() / kind / source_hash(source)
    d.mkdir(parents=True, exist_ok=True)
    return d


def find_source_cache_dir(kind: str, source: str | Path) -> Path | None:
    """Existing cache dir for a source (never creates anything), else None."""
    d = cache_root() / kind / source_hash(source)
    return d if (d / "index.json").exists() else None


def atomic_write_bytes(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.{uuid.uuid4().hex}.tmp")
    tmp.write_bytes(data)
    os.replace(tmp, path)


def atomic_write_parquet(df, path: Path, row_group_size: int = 100_000) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.{uuid.uuid4().hex}.tmp")
    df.to_parquet(tmp, engine="pyarrow", index=False, row_group_size=row_group_size)
    os.replace(tmp, path)


def read_index(cache_dir: Path) -> dict:
    p = cache_dir / "index.json"
    if p.exists():
        try:
            return json.loads(p.read_text())
        except Exception:
            pass
    return {"days": {}, "combined": None, "resampled": {}}


def write_index(cache_dir: Path, index: dict) -> None:
    atomic_write_bytes(cache_dir / "index.json", json.dumps(index).encode("utf-8"))
