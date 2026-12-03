"""Command line entrypoint: ``python -m workshop.cli <command> ...``."""
from __future__ import annotations

import argparse
import json
import sys
import time
import traceback
from pathlib import Path

from . import __version__


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="workshop", description="Backtest Workshop CLI")
    sub = p.add_subparsers(dest="command")
    sub.add_parser("version", help="Print package version")

    li = sub.add_parser("info", help="Dataset info (first/last, rolls, degraded days)")
    li.add_argument("--source", required=True, help="Databento dir or .parquet/.csv file")
    li.add_argument("--out", help="write JSON here (otherwise print to stdout)")

    ld = sub.add_parser("load", help="Load bars at a timeframe into a JSON file")
    ld.add_argument("--source", required=True)
    ld.add_argument("--timeframe", default="1m")
    ld.add_argument("--start", help="ISO string or epoch (s/ms/ns); inclusive")
    ld.add_argument("--end", help="ISO string or epoch (s/ms/ns); inclusive")
    ld.add_argument("--max-bars", type=int, default=300_000)
    ld.add_argument("--out", required=True)
    return p


def _write_json(path: str, obj: dict) -> None:
    p = Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(obj, separators=(",", ":")))


def cmd_info(args) -> int:
    from .data.dataset import Dataset

    ds = Dataset(args.source)
    info = ds.info()
    if args.out:
        _write_json(args.out, info)
        print(json.dumps({"ok": True, "out": args.out}))
    else:
        print(json.dumps(info))
    return 0


def cmd_load(args) -> int:
    from .data.dataset import Dataset
    from .data.generic_loader import parse_time_arg
    from .data.resample import check_timeframe

    t0 = time.perf_counter()
    check_timeframe(args.timeframe)
    start = parse_time_arg(args.start) if args.start else None
    end = parse_time_arg(args.end) if args.end else None
    ds = Dataset(args.source)
    bars, meta = ds.load(args.timeframe, start, end, args.max_bars)
    meta["cache_hit"] = bool(meta["cache_hit"])
    cols = [bars[c].tolist() for c in ("time", "open", "high", "low", "close", "volume")]
    rows = [list(r) for r in zip(*cols)]
    meta["elapsed_ms"] = int((time.perf_counter() - t0) * 1000)
    _write_json(args.out, {"meta": meta, "bars": rows})
    print(json.dumps({"ok": True, "out": args.out, "bar_count": meta["bar_count"],
                      "elapsed_ms": meta["elapsed_ms"], "cache_hit": meta["cache_hit"]}))
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        if args.command == "version":
            print(f"workshop {__version__}")
            return 0
        if args.command == "info":
            return cmd_info(args)
        if args.command == "load":
            return cmd_load(args)
        parser.print_help()
        return 0
    except Exception:
        traceback.print_exc(file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
