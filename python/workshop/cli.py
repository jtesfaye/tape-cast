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

    ind = sub.add_parser("indicator", help="Run / describe indicator scripts")
    isub = ind.add_subparsers(dest="indicator_command", required=True)
    ir = isub.add_parser("run", help="Run a script on a dataset -> indicator_output.json")
    ir.add_argument("--script", required=True)
    ir.add_argument("--source", required=True)
    ir.add_argument("--timeframe", default="1m")
    ir.add_argument("--start", help="ISO string or epoch (s/ms/ns); inclusive (same as `load`)")
    ir.add_argument("--end", help="ISO string or epoch (s/ms/ns); inclusive (same as `load`)")
    ir.add_argument("--max-bars", type=int, default=300_000)
    ir.add_argument("--params-json", help="JSON object of parameter overrides")
    ir.add_argument("--params-file", help="file containing a JSON object of parameter overrides")
    ir.add_argument("--out", required=True)
    sub.add_parser("worker", help="Persistent indicator/backtest worker (JSON lines on stdin/stdout)")

    bt = sub.add_parser("backtest", help="Backtests (Backtesting.py)")
    bsub = bt.add_subparsers(dest="backtest_command", required=True)
    br = bsub.add_parser("run", help="Run a strategy per a config JSON -> backtest_output.json")
    br.add_argument("--config", required=True, help="JSON config (strategy, source, timeframe, params, capital ...)")
    br.add_argument("--out", help="output path (default: config.out, else <tmp>/backtest-workshop/backtest_output.json)")
    idsc = isub.add_parser("describe", help="List a script's PARAMS")
    idsc.add_argument("--script", required=True)
    idsc.add_argument("--out", required=True)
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


def cmd_indicator(args) -> int:
    from .indicators import runner

    if args.indicator_command == "describe":
        res = runner.describe(args.script)
        _write_json(args.out, res)
        print(json.dumps({"ok": res["error"] is None, "out": args.out, "error": _first_line(res["error"])}))
        return 0
    from .data.generic_loader import parse_time_arg
    from .data.resample import check_timeframe

    check_timeframe(args.timeframe)
    overrides = runner.parse_overrides(args.params_json, args.params_file)  # bad JSON -> exit 1
    start = parse_time_arg(args.start) if args.start else None
    end = parse_time_arg(args.end) if args.end else None
    payload = runner.run_indicator(args.script, args.source, args.timeframe, start=start, end=end,
                                   max_bars=args.max_bars, overrides=overrides)
    runner.write_output(payload, args.out)  # strict JSON; a non-finite value becomes meta.error in place
    m = payload["meta"]
    print(json.dumps({"ok": m["error"] is None, "out": args.out, "error": _first_line(m["error"]),
                      "execution_ms": m["execution_ms"], "load_ms": m["load_ms"], "total_ms": m["total_ms"]}))
    return 0


def cmd_backtest(args) -> int:
    from .backtest import runner as btrunner

    payload, out = btrunner.run_config_file(args.config, args.out)  # config/dataset problems raise -> exit 1
    m, s = payload["meta"], payload["summary"]
    print(json.dumps({
        "ok": m["error"] is None, "out": out, "error": _first_line(m["error"]),
        "trades": s["total_trades"], "net_pnl": s["net_pnl"], "run_ms": m["run_ms"], "load_ms": m["load_ms"],
        "total_ms": m["total_ms"],
    }))
    return 0


def _first_line(tb: str | None) -> str | None:
    return tb.strip().splitlines()[-1] if tb else None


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
        if args.command == "indicator":
            return cmd_indicator(args)
        if args.command == "backtest":
            return cmd_backtest(args)
        if args.command == "worker":
            from .indicators.worker import main as worker_main

            return worker_main()
        parser.print_help()
        return 0
    except Exception:
        traceback.print_exc(file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
