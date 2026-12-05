"""Persistent indicator worker: ``python -m workshop.cli worker``.

Protocol: newline-delimited JSON on stdin/stdout, one request line -> one response line, strictly
sequential. Logs and anything a script prints go to stderr.

  request : {"id": 7, "op": "run", "script": "...", "source": "...", "timeframe": "5m",
             "start": 1700000000, "end": 1710000000, "max_bars": 300000, "params": {...}}
            {"id": 8, "op": "describe", "script": "..."}      (also accepts strategies)
            {"id": 11, "op": "backtest", "config": {"strategy": "...", "source": "...", "timeframe": "5m", ...}}
            {"id": 9, "op": "ping"}      {"id": 10, "op": "shutdown"}
  response: {"id": 7, "ok": true,  "result": <indicator_output.json payload | describe result>}
            {"id": 7, "ok": false, "error": {"type": "FileNotFoundError", "message": "...", "traceback": "..."}}
  startup : one line {"event": "ready", "pid": N}

Script problems (syntax error, exception, ``sys.exit``, bad output) are *not* protocol errors: they come
back as a normal ``ok: true`` payload with ``meta.error`` set, exactly like the one-shot CLI. ``ok: false`` is
for runner failures (missing script/dataset, bad request). A script that hangs or kills the process
(``os._exit``, segfault) cannot be handled in here: the parent enforces timeouts and restarts the worker.

Every run recompiles the script from source (see ``runner.loaded_script``), so edits are never stale; only the
loaded bars are cached (``FrameCache``).
"""
from __future__ import annotations

import json
import os
import sys
import threading
import time
import traceback
from typing import Any, TextIO

import pyarrow.parquet  # noqa: F401  (warm the heavy imports at startup, not on the first run)

from ..data import dataset  # noqa: F401
from ..data.resample import check_timeframe
from . import runner
from .frames import FrameCache


def handle_run(req: dict, cache: FrameCache) -> dict:
    t_total = time.perf_counter()
    timeframe = req.get("timeframe") or "1m"
    check_timeframe(timeframe)
    script, source = req.get("script"), req.get("source")
    if not script or not source:
        raise ValueError("run needs 'script' and 'source'")
    df, _meta, load_ms, _hit = cache.get(source, timeframe, req.get("start"), req.get("end"),
                                         int(req.get("max_bars") or 300_000))
    params = req.get("params") or {}
    if not isinstance(params, dict):
        raise ValueError("'params' must be an object")
    # scripts get their own copy: they may mutate df and must not corrupt the cache
    return runner.run_on_frame(script, df.copy(), timeframe, params, load_ms=load_ms, t_total=t_total)


def handle_backtest(req: dict, cache: FrameCache) -> dict:
    """Backtest per `req["config"]` (same shape as the `backtest run --config` JSON), on the cached bars."""
    from ..backtest.runner import run_backtest

    cfg = req.get("config")
    if not isinstance(cfg, dict):
        raise ValueError("backtest needs a 'config' object")
    return run_backtest(cfg, cache)


def handle(req: dict, cache: FrameCache) -> Any:
    op = req.get("op")
    if op == "run":
        return handle_run(req, cache)
    if op == "backtest":
        return handle_backtest(req, cache)
    if op == "describe":
        if not req.get("script"):
            raise ValueError("describe needs 'script'")
        return runner.describe(req["script"])
    if op == "ping":
        return {"pong": True, "pid": os.getpid()}
    raise ValueError(f"unknown op {op!r}")


def _error(e: BaseException) -> dict:
    return {"type": type(e).__name__, "message": str(e), "traceback": traceback.format_exc()}


def serve(inp: TextIO, out: TextIO) -> int:
    cache = FrameCache()
    out.write(json.dumps({"event": "ready", "pid": os.getpid()}) + "\n")
    out.flush()
    for line in inp:
        line = line.strip()
        if not line:
            continue
        rid = None
        try:
            req = json.loads(line)
            if not isinstance(req, dict):
                raise ValueError("request must be a JSON object")
            rid = req.get("id")
            if req.get("op") == "shutdown":
                out.write(json.dumps({"id": rid, "ok": True, "result": {"bye": True}}) + "\n")
                out.flush()
                return 0
            resp: dict = {"id": rid, "ok": True, "result": handle(req, cache)}
        except Exception as e:  # runner failure: report, keep serving
            resp = {"id": rid, "ok": False, "error": _error(e)}
        if resp["ok"] and isinstance(resp["result"], dict) and "overlays" in resp["result"]:
            # strict JSON; a non-finite value is turned into meta.error in place
            text = '{"id":%s,"ok":true,"result":%s}' % (json.dumps(rid), runner.dumps_payload(resp["result"]))
        elif resp["ok"] and isinstance(resp["result"], dict) and "equity_curve" in resp["result"]:
            from ..backtest.runner import dumps_strict  # backtest payload: same strictness, never kills the loop

            text = '{"id":%s,"ok":true,"result":%s}' % (json.dumps(rid), dumps_strict(resp["result"]))
        else:
            text = json.dumps(resp, allow_nan=False, separators=(",", ":"), default=str)
        out.write(text + "\n")
        out.flush()
    return 0


def _warm_backtesting() -> None:
    """Import Backtesting.py (bokeh-free) in the background so the first backtest does not pay for it."""
    try:
        from ..backtest import engine  # noqa: F401
        from ..backtest._btimport import import_backtesting

        import_backtesting()
    except Exception:
        pass  # the first backtest reports a real error


def main() -> int:
    """Entry point. Protect the protocol channel from stray output of any kind."""
    threading.Thread(target=_warm_backtesting, daemon=True).start()
    # Keep a private handle on the real stdout, then point fd 1 (and sys.stdout) at stderr so that
    # print(), C extensions and child processes writing to stdout can never corrupt the protocol.
    sys.dont_write_bytecode = True  # no stale .pyc for helper modules a script imports
    proto = os.fdopen(os.dup(1), "w", buffering=1, encoding="utf-8")
    os.dup2(2, 1)
    sys.stdout = sys.stderr
    return serve(sys.stdin, proto)
