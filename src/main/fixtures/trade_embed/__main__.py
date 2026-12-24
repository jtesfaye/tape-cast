"""Stand-in for `python -m trade_embed` used by Vitest.

Implements convert-tapecast (PROGRESS on stderr, artifacts on disk) and the
NDJSON worker protocol so the Electron bridge can be tested without the real
trade-embed install.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
from pathlib import Path


def _bars(t0: int, n: int = 12, px: float = 18000.0) -> list[list[float]]:
    out = []
    for i in range(n):
        o = px + i * 0.25
        out.append([t0 + i * 60, o, o + 1.0, o - 1.0, o + 0.25, 100.0 + i])
    return out


def _window(trade_id: str, side: str, pnl: float, cluster: int, t0: int) -> dict:
    bars = _bars(t0)
    return {
        "trade_id": trade_id,
        "side": side,
        "entry_time": bars[4][0],
        "exit_time": bars[8][0],
        "entry_price": bars[4][4],
        "exit_price": bars[8][4],
        "stop_loss": bars[4][4] - 5.0,
        "take_profit": None,
        "pnl": pnl,
        "pnl_points": pnl / 20.0,
        "r_multiple": pnl / 100.0,
        "mae": -0.19,
        "mfe": 0.22,
        "exit_reason": "signal",
        "cluster_id": cluster,
        "tags": [],
        "window_tf": "1m",
        "bars": bars,
        "entry_bar_time": bars[4][0],
        "exit_bar_time": bars[8][0],
    }


TRADES = [
    _window("T-001", "LONG", -5.8, 0, 1_707_251_400),
    _window("T-002", "SHORT", 42.5, 0, 1_707_255_000),
    _window("T-003", "LONG", 18.0, 1, 1_707_260_000),
    _window("T-004", "SHORT", -22.0, 1, 1_707_265_000),
]


def _report(run_id: str) -> dict:
    return {
        "meta": {
            "run_id": run_id,
            "trade_count": len(TRADES),
            "timeframes": {"exec": "5m", "inter": "15m", "higher": "1h", "combo": "5m+15m"},
            "spaces": ["vec_regime", "vec_exec", "vec_inter", "vec_higher", "vec_path"],
            "created_at": "2026-12-24T00:00:00Z",
        },
        "retrieval": {"k": 8, "mean_similarity": 0.81, "notes": None},
        "clustering": {"n_clusters": 2, "silhouette": 0.42},
        "confounders": {"roll_jumps": 0, "session": "mixed"},
        "dual_space": {"pre_entry_vs_path": 0.33},
        "skipped_toxicity": None,
    }


def _projection(space: str, method: str) -> dict:
    pts = []
    for i, t in enumerate(TRADES):
        pts.append(
            {
                "trade_id": t["trade_id"],
                "x": float(i) - 1.5,
                "y": float((i % 2) * 2 - 1),
                "cluster_id": t["cluster_id"],
                "side": t["side"],
                "pnl": t["pnl"],
                "pnl_points": t["pnl_points"],
                "r_multiple": t["r_multiple"],
                "mae": t["mae"],
                "mfe": t["mfe"],
                "entry_time": t["entry_time"],
                "exit_time": t["exit_time"],
                "exit_reason": t["exit_reason"],
                "tags": t["tags"],
            }
        )
    clusters = [
        {
            "cluster_id": 0,
            "label": "cluster 0",
            "count": 2,
            "win_rate": 0.5,
            "avg_pnl": 18.35,
            "net_pnl": 36.7,
            "avg_r": 0.18,
            "centroid": [-1.0, 0.0],
        },
        {
            "cluster_id": 1,
            "label": "cluster 1",
            "count": 2,
            "win_rate": 0.5,
            "avg_pnl": -2.0,
            "net_pnl": -4.0,
            "avg_r": -0.02,
            "centroid": [1.0, 0.0],
        },
    ]
    return {"method": method if method in ("pca", "umap") else "pca", "space": space, "points": pts, "clusters": clusters}


def convert_tapecast(argv: list[str]) -> int:
    p = argparse.ArgumentParser(prog="trade_embed convert-tapecast")
    p.add_argument("--backtest", required=True)
    p.add_argument("--cache", required=True)
    p.add_argument("--out-dir", required=True)
    p.add_argument("--projection-method", default="pca")
    p.add_argument("--encoder", default="structural")
    p.add_argument("--pooling", default="mean")
    p.add_argument("--timeframe")
    p.add_argument("--instrument")
    p.add_argument("--combo")
    p.add_argument("--partial-bars", action="store_true")
    args = p.parse_args(argv)

    if os.environ.get("TRADE_EMBED_MOCK_FAIL") == "1":
        print("mock convert failed", file=sys.stderr, flush=True)
        return 2

    delay = float(os.environ.get("TRADE_EMBED_MOCK_DELAY", "0") or 0)
    stages = ["convert", "encode", "index", "evaluate", "project"]
    out = Path(args.out_dir)
    out.mkdir(parents=True, exist_ok=True)
    backtest = json.loads(Path(args.backtest).read_text())
    trades = backtest.get("trades") or []
    run_id = out.name

    for i, stage in enumerate(stages, start=1):
        print(f"PROGRESS {i}/{len(stages)} {stage}", file=sys.stderr, flush=True)
        if delay:
            time.sleep(delay)

    report = _report(run_id)
    report["meta"]["trade_count"] = len(trades) or len(TRADES)
    (out / "report.json").write_text(json.dumps(report, indent=2))
    (out / "projection.json").write_text(json.dumps(_projection("hybrid", args.projection_method), indent=2))
    (out / "bars.parquet").write_bytes(b"PAR1mock")
    (out / "trades.parquet").write_bytes(b"PAR1mock")
    (out / "qdrant").mkdir(exist_ok=True)
    (out / "convert-args.json").write_text(
        json.dumps(
            {
                "backtest": args.backtest,
                "cache": args.cache,
                "out_dir": args.out_dir,
                "projection_method": args.projection_method,
                "encoder": args.encoder,
                "pooling": args.pooling,
                "timeframe": args.timeframe,
                "instrument": args.instrument,
                "combo": args.combo,
                "partial_bars": args.partial_bars,
                "trade_count": len(trades),
            },
            indent=2,
        )
    )
    return 0


def _reply(req_id, ok: bool, result=None, error=None) -> None:
    msg = {"id": req_id, "ok": ok}
    if ok:
        msg["result"] = result
    else:
        msg["error"] = error or {"type": "Error", "message": "error", "traceback": ""}
    sys.stdout.write(json.dumps(msg) + "\n")
    sys.stdout.flush()


def worker(argv: list[str]) -> int:
    p = argparse.ArgumentParser(prog="trade_embed worker")
    p.add_argument("--run-dir", required=True)
    args = p.parse_args(argv)
    run_dir = Path(args.run_dir)
    if not run_dir.is_dir():
        print(f"run dir missing: {run_dir}", file=sys.stderr, flush=True)
        return 1
    if os.environ.get("TRADE_EMBED_MOCK_WORKER_FAIL") == "1":
        print("mock worker refused to start", file=sys.stderr, flush=True)
        return 3

    print("worker starting", file=sys.stderr, flush=True)
    sys.stdout.write(json.dumps({"event": "ready", "pid": os.getpid()}) + "\n")
    sys.stdout.flush()

    report_path = run_dir / "report.json"
    report = json.loads(report_path.read_text()) if report_path.exists() else _report(run_dir.name)

    for raw in sys.stdin:
        line = raw.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except json.JSONDecodeError:
            continue
        op = req.get("op")
        req_id = req.get("id")
        if op == "shutdown":
            break
        if op == "ping":
            _reply(req_id, True, {"pong": True})
            continue
        if op == "report":
            _reply(req_id, True, report)
            continue
        if op == "projection":
            space = req.get("space") or "hybrid"
            method = req.get("method") or "pca"
            if method == "umap" and os.environ.get("TRADE_EMBED_MOCK_NO_UMAP") == "1":
                method = "pca"
            _reply(req_id, True, _projection(space, method))
            continue
        if op == "neighbors":
            space = req.get("space") or "hybrid"
            if space in ("path", "vec_path"):
                _reply(
                    req_id,
                    False,
                    error={
                        "type": "ValueError",
                        "message": "vec_path is rejected for neighbor queries",
                        "traceback": "ValueError: vec_path is rejected for neighbor queries",
                    },
                )
                continue
            trade_id = req.get("trade_id")
            query = next((t for t in TRADES if t["trade_id"] == trade_id), None)
            if query is None:
                _reply(req_id, False, error={"type": "KeyError", "message": f"unknown trade {trade_id}", "traceback": ""})
                continue
            k = int(req.get("k") or 8)
            neighbors = []
            rank = 1
            for t in TRADES:
                if t["trade_id"] == trade_id:
                    continue
                neighbors.append({**t, "rank": rank, "similarity": 0.9 - rank * 0.05, "distance": 0.1 * rank})
                rank += 1
                if len(neighbors) >= k:
                    break
            _reply(req_id, True, {"query": query, "neighbors": neighbors})
            continue
        if op == "divergent_pairs":
            limit = int(req.get("limit") or 20)
            pairs = [
                {
                    "trade_a_id": "T-001",
                    "trade_b_id": "T-002",
                    "pre_entry_similarity": 0.94,
                    "path_similarity": 0.21,
                    "pnl_diff": 48.3,
                    "r_diff": 0.48,
                    "summary": "Similar pre-entry, opposite outcome",
                }
            ][:limit]
            _reply(req_id, True, {"pairs": pairs})
            continue
        if op == "windows":
            ids = req.get("trade_ids") or []
            windows = [t for t in TRADES if t["trade_id"] in ids]
            _reply(req_id, True, {"windows": windows})
            continue
        if op == "crash":
            os._exit(9)
        _reply(req_id, False, error={"type": "ValueError", "message": f"unknown op {op}", "traceback": ""})
    return 0


def main(argv: list[str] | None = None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    if not argv:
        print("usage: python -m trade_embed convert-tapecast|worker ...", file=sys.stderr)
        return 2
    cmd, rest = argv[0], argv[1:]
    if cmd == "convert-tapecast":
        return convert_tapecast(rest)
    if cmd == "worker":
        return worker(rest)
    print(f"unknown command {cmd}", file=sys.stderr)
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
