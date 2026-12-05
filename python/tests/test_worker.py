import itertools
import json
import os
import select
import subprocess
import sys
import textwrap
import time
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from workshop.data import cache as wcache
from workshop.indicators.runner import price_decimals, run_indicator

REPO = Path(__file__).resolve().parents[2]
EXAMPLES = REPO / "indicators"
REAL_SOURCE = "/Volumes/My Passport/HistoricalData/NQ-5-Year_data-per-day/GLBX-20261202-SXPDMNKRXE"


class Worker:
    """Minimal parent: spawn `workshop.cli worker`, send JSON lines, read JSON lines with a timeout."""

    def __init__(self):
        self.proc = subprocess.Popen(
            [sys.executable, "-m", "workshop.cli", "worker"],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, cwd=REPO,
        )
        self.buf = b""
        self.ids = itertools.count(1)
        self.ready = self._readline(30)

    def _readline(self, timeout: float) -> dict:
        end = time.time() + timeout
        fd = self.proc.stdout.fileno()
        while b"\n" not in self.buf:
            left = end - time.time()
            if left <= 0:
                raise TimeoutError("worker did not answer in time")
            if select.select([fd], [], [], left)[0]:
                chunk = os.read(fd, 1 << 20)
                if not chunk:
                    raise EOFError("worker closed stdout")
                self.buf += chunk
        line, self.buf = self.buf.split(b"\n", 1)
        return json.loads(line)

    def send_raw(self, text: str):
        self.proc.stdin.write(text.encode() + b"\n")
        self.proc.stdin.flush()

    def request(self, op: str, timeout: float = 30, **kw) -> dict:
        rid = next(self.ids)
        self.send_raw(json.dumps({"id": rid, "op": op, **kw}))
        resp = self._readline(timeout)
        assert resp["id"] == rid
        return resp

    def run(self, script, source, tf="5m", timeout=30, **kw):
        return self.request("run", timeout, script=str(script), source=str(source), timeframe=tf, **kw)

    def close(self):
        if self.proc.poll() is None:
            self.proc.kill()
        self.proc.wait()
        for f in (self.proc.stdin, self.proc.stdout, self.proc.stderr):
            f.close()


@pytest.fixture
def worker():
    w = Worker()
    yield w
    w.close()


@pytest.fixture(scope="module")
def csv_source(tmp_path_factory):
    d = tmp_path_factory.mktemp("wcsv")
    rng = np.random.default_rng(7)
    t = pd.date_range("2024-03-01 14:00", periods=600, freq="1min", tz="UTC")
    close = np.round(100 + np.cumsum(rng.normal(0, 0.3, len(t))), 2)
    df = pd.DataFrame({"time": t.strftime("%Y-%m-%dT%H:%M:%S"), "open": close - 0.1, "high": close + 0.4,
                       "low": close - 0.4, "close": close, "volume": 5})
    p = d / "x.csv"
    df.to_csv(p, index=False)
    return p


def script(tmp_path, body, name="s.py"):
    p = tmp_path / name
    p.write_text(textwrap.dedent(body))
    return p


ECHO_CLOSE = """
    def compute(df, params):
        return {"markers": [{"time": int(df["time"].iloc[-1]), "text": f"close={df['close'].iloc[-1]}"}]}
    """


# ---------------- protocol ----------------

def test_ready_ping_unknown_op_and_bad_json_keep_the_worker_alive(worker):
    assert worker.ready["event"] == "ready"
    r = worker.request("ping")
    assert r["ok"] and r["result"]["pong"] and r["result"]["pid"] == worker.proc.pid
    bad = worker.request("nope")
    assert bad["ok"] is False and bad["error"]["type"] == "ValueError"
    worker.send_raw("{this is not json")
    assert worker._readline(10)["ok"] is False
    worker.send_raw("[1, 2]")  # valid JSON but not an object
    assert worker._readline(10)["ok"] is False
    assert worker.request("ping")["ok"]


def test_describe_and_shutdown(worker):
    d = worker.request("describe", script=str(EXAMPLES / "ema.py"))
    assert d["ok"] and d["result"]["error"] is None
    assert [p["name"] for p in d["result"]["params"]] == ["length", "color"]
    r = worker.request("shutdown")
    assert r["ok"]
    assert worker.proc.wait(10) == 0


def test_runner_failures_are_protocol_errors_script_errors_are_payloads(worker, csv_source, tmp_path):
    missing = worker.run(tmp_path / "nope.py", csv_source)
    assert missing["ok"] is False and missing["error"]["type"] == "FileNotFoundError"
    assert "script not found" in missing["error"]["message"]
    nodata = worker.run(EXAMPLES / "ema.py", tmp_path / "nodata.csv")
    assert nodata["ok"] is False and "source not found" in nodata["error"]["message"]
    bad_tf = worker.run(EXAMPLES / "ema.py", csv_source, tf="15s")
    assert bad_tf["ok"] is False and "15s unavailable" in bad_tf["error"]["message"]
    s = script(tmp_path, "def compute(df, params):\n    raise RuntimeError('user bug')\n")
    r = worker.run(s, csv_source)
    assert r["ok"] is True and "RuntimeError: user bug" in r["result"]["meta"]["error"]
    assert worker.request("ping")["ok"]


# ---------------- caching + freshness ----------------

def test_second_run_skips_loading_and_matches_one_shot_output(worker, csv_source):
    ema = EXAMPLES / "ema.py"
    a = worker.run(ema, csv_source)["result"]
    b = worker.run(ema, csv_source)["result"]
    assert a["meta"]["load_ms"] > 0
    assert b["meta"]["load_ms"] == 0
    assert a["overlays"] == b["overlays"] and b["meta"]["error"] is None
    one_shot = run_indicator(ema, str(csv_source), "5m")
    assert one_shot["overlays"] == a["overlays"]
    assert {k for k in a["meta"]} == {k for k in one_shot["meta"]}
    # a different window / timeframe is a different cache entry
    c = worker.run(ema, csv_source, tf="15m")["result"]
    assert c["meta"]["load_ms"] > 0 and c["meta"]["bar_count"] < a["meta"]["bar_count"]
    d = worker.run(ema, csv_source, start=int(pd.Timestamp("2024-03-01 18:00", tz="UTC").timestamp()))["result"]
    assert d["meta"]["load_ms"] > 0 and d["meta"]["bar_count"] < a["meta"]["bar_count"]


def test_changed_source_file_invalidates_the_bar_cache(worker, csv_source, tmp_path):
    p = tmp_path / "grow.csv"
    p.write_text(csv_source.read_text())
    ema = EXAMPLES / "ema.py"
    first = worker.run(ema, p, tf="1m")["result"]["meta"]
    assert worker.run(ema, p, tf="1m")["result"]["meta"]["load_ms"] == 0
    with open(p, "a") as f:
        f.write("2024-03-02T00:00:00,100,101,99,100.5,5\n")
    time.sleep(0.01)
    again = worker.run(ema, p, tf="1m")["result"]["meta"]
    assert again["bar_count"] == first["bar_count"] + 1 and again["load_ms"] > 0


def test_scripts_are_recompiled_every_run_even_same_size_same_second(worker, csv_source, tmp_path):
    s = tmp_path / "fresh.py"
    tpl = "def compute(df, params):\n    return {{'markers': [{{'time': int(df['time'].iloc[0]), 'text': '{}'}}]}}\n"
    s.write_text(tpl.format("one"))
    assert worker.run(s, csv_source)["result"]["overlays"]["markers"][0]["text"] == "one"
    s.write_text(tpl.format("two"))
    assert worker.run(s, csv_source)["result"]["overlays"]["markers"][0]["text"] == "two"
    s.write_text("def compute(df, params:\n")  # syntax error now
    r = worker.run(s, csv_source)["result"]
    assert "SyntaxError" in r["meta"]["error"] and r["overlays"]["markers"] == []
    s.write_text(tpl.format("six"))
    assert worker.run(s, csv_source)["result"]["overlays"]["markers"][0]["text"] == "six"


def test_helper_modules_next_to_the_script_are_reloaded_on_every_run(worker, csv_source, tmp_path):
    helper = tmp_path / "myhelper.py"
    helper.write_text("TEXT = 'v1'\n")
    s = script(tmp_path, """
        import myhelper
        def compute(df, params):
            return {"markers": [{"time": int(df["time"].iloc[0]), "text": myhelper.TEXT}]}
        """, "uses_helper.py")
    assert worker.run(s, csv_source)["result"]["overlays"]["markers"][0]["text"] == "v1"
    helper.write_text("TEXT = 'v2'\n")  # same length, same second
    assert worker.run(s, csv_source)["result"]["overlays"]["markers"][0]["text"] == "v2"
    helper.write_text("TEXT = 'v3'\n")
    assert worker.run(s, csv_source)["result"]["overlays"]["markers"][0]["text"] == "v3"


def test_script_mutating_df_cannot_corrupt_the_cached_bars(worker, csv_source, tmp_path):
    mutate = script(tmp_path, """
        def compute(df, params):
            df["close"] = 0.0
            return {}
        """, "mutate.py")
    echo = script(tmp_path, ECHO_CLOSE, "echo.py")
    before = worker.run(echo, csv_source)["result"]["overlays"]["markers"][0]["text"]
    assert worker.run(mutate, csv_source)["result"]["meta"]["error"] is None
    after = worker.run(echo, csv_source)["result"]
    assert after["meta"]["load_ms"] == 0  # served from the cache ...
    assert after["overlays"]["markers"][0]["text"] == before  # ... and still pristine


# ---------------- robustness ----------------

def test_sys_exit_inside_compute_is_a_script_error_and_the_worker_survives(worker, csv_source, tmp_path):
    s = script(tmp_path, "import sys\ndef compute(df, params):\n    sys.exit(2)\n")
    r = worker.run(s, csv_source)
    assert r["ok"] and "SystemExit" in r["result"]["meta"]["error"]
    top = script(tmp_path, "import sys\nsys.exit('at import')\ndef compute(df, params): return {}\n", "top.py")
    assert "SystemExit" in worker.run(top, csv_source)["result"]["meta"]["error"]
    assert worker.request("ping")["ok"] and worker.proc.poll() is None


def test_stdout_output_of_scripts_cannot_corrupt_the_protocol(worker, csv_source, tmp_path):
    s = script(tmp_path, """
        import os, sys, subprocess
        print("top-level print")
        def compute(df, params):
            print("print in compute")
            sys.stdout.write("raw write\\n")
            os.write(1, b"low-level fd 1 write\\n")
            subprocess.run([sys.executable, "-c", "print('child process output')"])
            return {"markers": [{"time": int(df["time"].iloc[0]), "text": "ok"}]}
        """)
    r = worker.run(s, csv_source)
    assert r["ok"] and r["result"]["meta"]["error"] is None
    assert r["result"]["overlays"]["markers"][0]["text"] == "ok"
    assert worker.request("ping")["ok"]
    worker.proc.stdin.close()  # EOF -> clean exit
    assert worker.proc.wait(10) == 0
    err = worker.proc.stderr.read().decode()
    assert "print in compute" in err and "low-level fd 1 write" in err  # went to stderr instead


def test_hang_needs_a_parent_timeout_then_a_fresh_worker_works(csv_source, tmp_path):
    hang = script(tmp_path, "def compute(df, params):\n    while True:\n        pass\n", "hang.py")
    w = Worker()
    try:
        with pytest.raises(TimeoutError):
            w.run(hang, csv_source, timeout=1.5)  # what the parent does: give up ...
        w.proc.kill()  # ... kill ...
        w.proc.wait()
    finally:
        w.close()
    w2 = Worker()  # ... and restart
    try:
        assert w2.run(EXAMPLES / "ema.py", csv_source)["ok"]
    finally:
        w2.close()


def test_hard_crash_ends_the_process_and_a_new_worker_serves_requests(csv_source, tmp_path):
    crash = script(tmp_path, "import os\ndef compute(df, params):\n    os._exit(3)\n", "crash.py")
    w = Worker()
    try:
        with pytest.raises(EOFError):
            w.run(crash, csv_source)
        assert w.proc.wait(10) == 3
    finally:
        w.close()
    w2 = Worker()
    try:
        assert w2.run(EXAMPLES / "ema.py", csv_source)["result"]["meta"]["error"] is None
    finally:
        w2.close()


# ---------------- payload precision ----------------

def test_price_decimals_follow_the_data_precision():
    assert price_decimals(np.array([27180.25, 27180.5, 27181.0])) == 4  # NQ quarter ticks
    assert price_decimals(np.array([100.0, 101.0])) == 2
    assert price_decimals(np.array([1.12345, 1.12346])) == 6  # capped
    assert price_decimals(np.array([])) == 4


def test_output_values_are_rounded_to_data_precision_plus_guard_digits(worker, csv_source):
    r = worker.run(EXAMPLES / "ema.py", csv_source)["result"]
    vals = [pt["value"] for pt in r["overlays"]["lines"][0]["data"]]
    assert vals and all(round(v, 4) == v for v in vals)  # 2-decimal prices -> 4 decimals
    assert any(round(v, 2) != v for v in vals)  # ... but not collapsed to the data precision


# ---------------- real data: warm timings ----------------

def _have_cache() -> bool:
    d = wcache.find_source_cache_dir("databento", REAL_SOURCE)
    return bool(d and (d / "continuous_1m.parquet").exists())


@pytest.mark.skipif(not _have_cache(), reason="no cached NQ dataset (./cache) available")
@pytest.mark.parametrize("name", ["ema", "fvg"])
def test_warm_run_on_real_5m_is_fast(worker, name, capsys):
    script_path = EXAMPLES / f"{name}.py"
    first = worker.run(script_path, REAL_SOURCE, timeout=60)["result"]
    assert first["meta"]["error"] is None and first["meta"]["bar_count"] > 20_000
    totals, sizes = [], []
    for _ in range(5):
        t0 = time.perf_counter()
        resp = worker.run(script_path, REAL_SOURCE)
        wall = (time.perf_counter() - t0) * 1000
        meta = resp["result"]["meta"]
        assert meta["load_ms"] == 0 and meta["error"] is None
        totals.append((meta["total_ms"], wall))
        sizes.append(len(json.dumps(resp["result"])))
    med_total = sorted(t for t, _ in totals)[2]
    med_wall = sorted(w for _, w in totals)[2]
    with capsys.disabled():
        print(f"\n[warm] {name}: bars={first['meta']['bar_count']} load_ms(first)={first['meta']['load_ms']} "
              f"runner_total_ms(median)={med_total} wall_ms(median, incl. pipe+parse)={med_wall:.0f} "
              f"payload={sizes[0] / 1024:.0f}KB")
    assert med_wall < 400


# ---------------- backtest op ----------------

BUY_ONCE = """
from backtesting import Strategy


class Once(Strategy):
    def init(self):
        pass

    def next(self):
        if len(self.data) - 1 == 5:
            self.buy(size=2, tag="W")
"""


def bt_config(strategy, source, **over):
    return {"strategy": str(strategy), "source": str(source), "timeframe": "1m", **over}


def test_backtest_op_reuses_the_bar_cache_and_returns_the_contract(worker, csv_source, tmp_path):
    s = script(tmp_path, BUY_ONCE, "once.py")
    first = worker.request("backtest", 60, config=bt_config(s, csv_source))
    assert first["ok"], first
    r1 = first["result"]
    assert r1["meta"]["error"] is None and r1["summary"]["total_trades"] == 1 and r1["trades"][0]["size"] == 2
    assert r1["trades"][0]["tags"] == ["W"] and r1["trades"][0]["exit_reason"] == "end"
    assert set(r1) == {"meta", "summary", "equity_curve", "trades"}
    assert r1["meta"]["load_ms"] > 0
    second = worker.request("backtest", 60, config=bt_config(s, csv_source, contracts=3))["result"]
    assert second["meta"]["load_ms"] == 0  # same bars as the first run (and as the chart / indicators): served from the cache
    assert second["trades"][0]["size"] == 2  # explicit size= in the strategy wins over the configured contracts
    # indicator runs on the same worker share that cache entry
    ind = worker.run(EXAMPLES / "ema.py", csv_source, tf="1m")["result"]
    assert ind["meta"]["load_ms"] == 0


def test_backtest_strategy_errors_are_payloads_config_errors_are_protocol_errors(worker, csv_source, tmp_path):
    bad = script(tmp_path, "from backtesting import Strategy\n\nclass B(Strategy):\n    def init(self):\n        raise ValueError('nope')\n    def next(self): pass\n", "bad.py")
    r = worker.request("backtest", 60, config=bt_config(bad, csv_source))
    assert r["ok"] and "ValueError: nope" in r["result"]["meta"]["error"] and r["result"]["trades"] == []
    assert f'File "{bad}", line 5, in init' in r["result"]["meta"]["error"]
    for conf, needle in (
        (bt_config(tmp_path / "missing.py", csv_source), "strategy script not found"),
        (bt_config(bad, tmp_path / "nodata.csv"), "source not found"),
        (bt_config(bad, csv_source, contracts=0.5), "contracts"),
        ("not-an-object", "needs a 'config' object"),
    ):
        r = worker.request("backtest", 60, config=conf)
        assert r["ok"] is False and needle in r["error"]["message"], (conf, r)
    assert worker.request("ping")["ok"]  # the worker survived all of it


def test_backtest_strategy_calling_sys_exit_does_not_kill_the_worker(worker, csv_source, tmp_path):
    s = script(tmp_path, "import sys\nfrom backtesting import Strategy\n\nclass X(Strategy):\n    def init(self):\n        pass\n    def next(self):\n        sys.exit(2)\n", "x.py")
    r = worker.request("backtest", 60, config=bt_config(s, csv_source))
    assert r["ok"] and "SystemExit" in r["result"]["meta"]["error"]
    assert worker.request("ping")["ok"]


@pytest.mark.skipif(not _have_cache(), reason="no cached NQ dataset (./cache) available")
def test_backtest_on_real_5m_through_the_worker_is_fast_when_warm(worker):
    cfg_ = bt_config(REPO / "strategies" / "session_sweep.py", REAL_SOURCE, timeframe="5m")
    first = worker.request("backtest", 120, config=cfg_)["result"]
    assert first["meta"]["error"] is None and first["summary"]["total_trades"] > 5
    t0 = time.perf_counter()
    again = worker.request("backtest", 120, config=cfg_)
    wall = (time.perf_counter() - t0) * 1000
    assert again["result"]["meta"]["load_ms"] == 0 and again["result"]["summary"] == first["summary"]
    assert wall < 5000
