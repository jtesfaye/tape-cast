import json
import math
import re
import textwrap
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from workshop.cli import main
from workshop.data import cache as wcache
from workshop.indicators.overlays import OverlayError, normalize_overlays
from workshop.indicators.params import ParamError, coerce, effective_params, parse_params

REPO = Path(__file__).resolve().parents[2]
EXAMPLES = REPO / "indicators"
REAL_SOURCE = "/Volumes/My Passport/HistoricalData/NQ-5-Year_data-per-day/GLBX-20261202-SXPDMNKRXE"


def _strict_loads(text: str):
    def bad(c):
        raise AssertionError(f"non-strict JSON constant {c}")
    return json.loads(text, parse_constant=bad)


def run(tmp_path, script, source, tf="5m", extra=(), expect_rc=0, name="out.json"):
    out = tmp_path / name
    rc = main(["indicator", "run", "--script", str(script), "--source", str(source), "--timeframe", tf,
               "--out", str(out), *extra])
    assert rc == expect_rc
    return _strict_loads(out.read_text()) if rc == 0 else None


@pytest.fixture(scope="module")
def csv_source(tmp_path_factory):
    d = tmp_path_factory.mktemp("csv")
    rng = np.random.default_rng(1)
    t = pd.date_range("2024-03-01 14:00", periods=400, freq="1min", tz="UTC")
    close = 100 + np.cumsum(rng.normal(0, 0.3, len(t)))
    df = pd.DataFrame({"time": t.strftime("%Y-%m-%dT%H:%M:%S"), "open": close - 0.1,
                       "high": close + 0.4, "low": close - 0.4, "close": close, "volume": 5})
    p = d / "x.csv"
    df.to_csv(p, index=False)
    return p


def script(tmp_path, body, name="s.py"):
    p = tmp_path / name
    p.write_text(textwrap.dedent(body))
    return p


# ---------------- params ----------------

def test_params_plain_and_spec_forms():
    specs = {s.name: s for s in parse_params({
        "n": 20, "x": 1.5, "flag": True, "name": "abc",
        "len": {"default": 14, "min": 2, "max": 50, "step": 1, "label": "Length"},
        "sess": {"default": "london", "choices": ["asia", "london"]},
    })}
    assert [specs[k].type for k in ("n", "x", "flag", "name", "len", "sess")] == \
        ["int", "float", "bool", "str", "int", "choice"]
    d = specs["len"].to_dict()
    assert d == {"name": "len", "default": 14, "type": "int", "min": 2, "max": 50, "step": 1,
                 "choices": None, "label": "Length"}
    assert specs["sess"].to_dict()["choices"] == ["asia", "london"]
    assert specs["n"].to_dict()["label"] == "n"


def test_params_validation_and_coercion():
    specs = parse_params({"len": {"default": 14, "min": 2, "max": 50}, "b": False,
                          "c": {"default": 20, "choices": [18, 20]}})
    assert effective_params(specs, {"len": "30", "b": "true", "c": "18"}) == {"len": 30, "b": True, "c": 18}
    for bad in ({"len": 1}, {"len": 51}, {"len": 2.5}, {"len": "x"}, {"b": "maybe"}, {"c": 19}, {"nope": 1}):
        with pytest.raises(ParamError):
            effective_params(specs, bad)
    with pytest.raises(ParamError):
        parse_params({"a": {"min": 1}})  # no default
    with pytest.raises(ParamError):
        parse_params({"a": {"default": 1, "bogus": 2}})
    with pytest.raises(ParamError):
        parse_params({"a": {"default": "z", "choices": ["a"]}})
    with pytest.raises(ParamError):
        parse_params({"a": [1, 2]})
    assert coerce(specs[0], 7.0) == 7


# ---------------- overlay normalization ----------------

def test_normalize_series_nan_timestamps_and_strictness():
    idx = pd.date_range("2024-01-01", periods=4, freq="1min", tz="UTC")
    s = pd.Series([1.0, np.nan, np.inf, 2.123456789], index=idx)
    out = normalize_overlays({"lines": [{"id": "a", "data": s}],
                              "zones": [{"startTime": idx[0], "endTime": 1704067500, "topPrice": 1, "bottomPrice": 2}],
                              "markers": [{"time": idx[1].to_pydatetime(), "shape": "circle"}]})
    data = out["lines"][0]["data"]
    assert data == [{"time": 1704067200, "value": 1.0}, {"time": 1704067380, "value": 2.123457}]
    z = out["zones"][0]
    assert (z["topPrice"], z["bottomPrice"]) == (2.0, 1.0) and z["startTime"] == 1704067200
    assert out["markers"][0]["time"] == 1704067260 and out["horizontal_levels"] == []
    json.dumps(out, allow_nan=False)


def test_normalize_errors_are_clear():
    cases = [
        (None, "compute() must return a dict"),
        ({"bogus": []}, "unknown key"),
        ({"lines": [{"data": []}], "zones": "x"}, "zones: expected a list"),
        ({"lines": [{"id": "a", "data": []}, {"id": "a", "data": []}]}, "duplicate id"),
        ({"lines": [{"data": [], "color": "not a color!"}]}, "invalid color"),
        ({"lines": [{"data": [], "lineWidth": 9}]}, "lineWidth"),
        ({"lines": [{"data": [(1_700_000_000_000, 1.0)]}]}, "SECONDS"),
        ({"zones": [{"startTime": 5, "endTime": 1, "topPrice": 1, "bottomPrice": 0}]}, "before startTime"),
        ({"zones": [{"startTime": 1, "endTime": 2, "topPrice": float("nan"), "bottomPrice": 0}]}, "NaN/inf"),
        ({"markers": [{"time": 1, "position": "left"}]}, "position"),
        ({"horizontal_levels": [{"price": 1}]}, "missing required"),
        ({"lines": [{"data": pd.Series([1.0], index=["a"])}]}, "index"),
    ]
    for result, msg in cases:
        with pytest.raises(OverlayError, match=re.escape(msg)):
            normalize_overlays(result)


# ---------------- error handling / fresh import (synthetic CSV, fast) ----------------

def test_syntax_error_reports_traceback_with_line_exit0(tmp_path, csv_source, capsys):
    s = script(tmp_path, "PARAMS = {}\n\ndef compute(df, params):\n    return {'lines': [\n")
    payload = run(tmp_path, s, csv_source)
    err = payload["meta"]["error"]
    assert "SyntaxError" in err and str(s) in err and "line 4" in err
    assert payload["overlays"] == {"lines": [], "zones": [], "horizontal_levels": [], "markers": []}
    status = json.loads(capsys.readouterr().out.strip().splitlines()[-1])
    assert status["ok"] is False and "SyntaxError" in status["error"]


def test_exception_in_compute_has_user_line(tmp_path, csv_source):
    s = script(tmp_path, """
        def compute(df, params):
            x = 1
            raise RuntimeError("boom from user code")
        """)
    payload = run(tmp_path, s, csv_source)
    err = payload["meta"]["error"]
    assert "RuntimeError: boom from user code" in err
    assert f'File "{s}", line 4, in compute' in err
    assert payload["meta"]["bar_count"] > 0 and payload["overlays"]["lines"] == []


def test_import_error_and_missing_compute_and_bad_return(tmp_path, csv_source):
    cases = {
        "imp": ("import module_that_does_not_exist\n", "ModuleNotFoundError"),
        "nocompute": ("PARAMS = {}\n", "must define compute"),
        "none": ("def compute(df, params):\n    pass\n", "must return a dict"),
        "badparams": ("PARAMS = [1]\ndef compute(df, params): return {}\n", "PARAMS must be a dict"),
        "exit": ("import sys\ndef compute(df, params):\n    sys.exit(3)\n", "SystemExit"),
        "nan": ("def compute(df, params):\n    return {'zones': [{'startTime': 1, 'endTime': 2, "
                "'topPrice': float('nan'), 'bottomPrice': 0}]}\n", "NaN/inf"),
    }
    for name, (src, needle) in cases.items():
        s = tmp_path / f"{name}.py"
        s.write_text(src)
        payload = run(tmp_path, s, csv_source, name=f"{name}.json")
        assert needle in payload["meta"]["error"], name
        assert payload["overlays"]["lines"] == []


def test_print_in_script_does_not_break_status_line(tmp_path, csv_source, capsys):
    s = script(tmp_path, """
        print("hello from the user script")
        def compute(df, params):
            print("in compute")
            return {}
        """)
    payload = run(tmp_path, s, csv_source)
    assert payload["meta"]["error"] is None
    out = capsys.readouterr()
    assert json.loads(out.out.strip().splitlines()[-1])["ok"] is True
    assert "hello from the user script" in out.err


def test_fresh_import_every_run_even_same_size_same_second(tmp_path, csv_source):
    s = tmp_path / "fresh.py"
    tpl = "def compute(df, params):\n    return {{'lines': [{{'id': 'a', 'name': '{}', 'data': df['close']}}]}}\n"
    s.write_text(tpl.format("one"))
    assert run(tmp_path, s, csv_source)["overlays"]["lines"][0]["name"] == "one"
    s.write_text(tpl.format("two"))  # same length, immediately after
    assert run(tmp_path, s, csv_source)["overlays"]["lines"][0]["name"] == "two"


def test_params_overrides_and_errors_via_cli(tmp_path, csv_source):
    s = script(tmp_path, """
        PARAMS = {"n": {"default": 5, "min": 1, "max": 10}, "label": "x"}
        def compute(df, params):
            return {"markers": [{"time": int(df["time"].iloc[-1]), "text": f"{params['label']}{params['n']}"}]}
        """)
    p = run(tmp_path, s, csv_source)
    assert p["meta"]["params"] == {"n": 5, "label": "x"} and p["overlays"]["markers"][0]["text"] == "x5"
    # the schema travels with every run (so the app needs no separate describe call)
    assert [(q["name"], q["type"]) for q in p["meta"]["params_schema"]] == [("n", "int"), ("label", "str")]
    p = run(tmp_path, s, csv_source, extra=["--params-json", '{"n": "7", "label": "q"}'])
    assert p["meta"]["params"] == {"n": 7, "label": "q"} and p["overlays"]["markers"][0]["text"] == "q7"
    pf = tmp_path / "p.json"
    pf.write_text('{"n": 9}')
    assert run(tmp_path, s, csv_source, extra=["--params-file", str(pf)])["meta"]["params"]["n"] == 9
    for bad in ('{"zzz": 1}', '{"n": 99}', '{"n": 1.5}'):
        p = run(tmp_path, s, csv_source, extra=["--params-json", bad])
        assert p["meta"]["error"] and "ParamError" in p["meta"]["error"]
        assert len(p["meta"]["params_schema"]) == 2  # schema still reported so the UI can heal bad overrides
        assert p["overlays"]["markers"] == []
    assert "unknown parameter" in run(tmp_path, s, csv_source, extra=["--params-json", '{"zzz": 1}'])["meta"]["error"]


def test_internal_failures_exit_nonzero(tmp_path, csv_source):
    ok = script(tmp_path, "def compute(df, params): return {}\n", "ok.py")
    assert main(["indicator", "run", "--script", str(ok), "--source", str(tmp_path / "nope"),
                 "--out", str(tmp_path / "o.json")]) == 1
    assert main(["indicator", "run", "--script", str(tmp_path / "missing.py"), "--source", str(csv_source),
                 "--out", str(tmp_path / "o.json")]) == 1
    assert main(["indicator", "run", "--script", str(ok), "--source", str(csv_source),
                 "--params-json", "{not json", "--out", str(tmp_path / "o.json")]) == 1
    assert main(["indicator", "run", "--script", str(ok), "--source", str(csv_source), "--timeframe", "15s",
                 "--out", str(tmp_path / "o.json")]) == 1
    assert main(["indicator", "describe", "--script", str(tmp_path / "missing.py"),
                 "--out", str(tmp_path / "d.json")]) == 1


def test_describe_script_errors_exit0(tmp_path):
    s = script(tmp_path, "PARAMS = {'a': {'default': 1, 'wat': 2}}\ndef compute(df, params): return {}\n")
    out = tmp_path / "d.json"
    assert main(["indicator", "describe", "--script", str(s), "--out", str(out)]) == 0
    d = json.loads(out.read_text())
    assert d["params"] == [] and "unknown keys" in d["error"]


def test_run_uses_same_bars_as_load(tmp_path, csv_source):
    s = script(tmp_path, """
        def compute(df, params):
            assert isinstance(df.index, __import__("pandas").DatetimeIndex) and str(df.index.tz) == "UTC"
            assert list(df.columns) == ["open", "high", "low", "close", "volume", "time"]
            assert (df.index.view("int64") // 10**9 == df["time"]).all() if hasattr(df.index, "view") else True
            return {"markers": [{"time": int(df["time"].iloc[0])}, {"time": int(df["time"].iloc[-1])}]}
        """)
    loaded = tmp_path / "bars.json"
    assert main(["load", "--source", str(csv_source), "--timeframe", "5m", "--out", str(loaded)]) == 0
    bars = json.loads(loaded.read_text())
    p = run(tmp_path, s, csv_source, tf="5m")
    assert p["meta"]["error"] is None, p["meta"]["error"]
    assert p["meta"]["bar_count"] == bars["meta"]["bar_count"]
    assert [m["time"] for m in p["overlays"]["markers"]] == [bars["bars"][0][0], bars["bars"][-1][0]]


# ---------------- examples on real (cached) data ----------------

def _have_cache() -> bool:
    d = wcache.find_source_cache_dir("databento", REAL_SOURCE)
    return bool(d and (d / "continuous_1m.parquet").exists())


needs_data = pytest.mark.skipif(not _have_cache(), reason="no cached NQ dataset (./cache) available")
EXAMPLE_NAMES = ["ema", "fvg", "sessions_sweeps", "rsi"]


def test_describe_each_example(tmp_path):
    expected = {"ema": {"length", "color"}, "fvg": {"min_gap", "max_bars", "max_zones", "fill_on", "show_filled"},
                "sessions_sweeps": {"asia_start_hour", "max_sessions", "show_sweeps"},
                "rsi": {"length", "overbought", "oversold"}}
    for name in EXAMPLE_NAMES:
        out = tmp_path / f"{name}.json"
        assert main(["indicator", "describe", "--script", str(EXAMPLES / f"{name}.py"), "--out", str(out)]) == 0
        d = json.loads(out.read_text())
        assert d["error"] is None and d["script_name"] == f"{name}.py"
        assert {p["name"] for p in d["params"]} == expected[name]
        for p in d["params"]:
            assert set(p) == {"name", "default", "type", "min", "max", "step", "choices", "label"}
            assert p["type"] in ("int", "float", "bool", "str", "choice") and p["label"]
    sess = {p["name"]: p for p in json.loads((tmp_path / "sessions_sweeps.json").read_text())["params"]}
    assert sess["asia_start_hour"]["type"] == "choice" and sess["asia_start_hour"]["choices"] == [18, 20]


@pytest.fixture(scope="module")
def real_bars():
    from workshop.data.dataset import Dataset
    bars, meta = Dataset(REAL_SOURCE).load("5m")
    return bars, meta


def _check_schema(p, bars):
    lo_t, hi_t = int(bars["time"].iloc[0]), int(bars["time"].iloc[-1])
    pmin, pmax = float(bars["low"].min()), float(bars["high"].max())
    pad = (pmax - pmin) * 0.05
    m = p["meta"]
    assert m["error"] is None, m["error"]
    assert isinstance(m["execution_ms"], int) and m["execution_ms"] >= 0
    assert {"script_name", "execution_ms", "error", "load_ms", "total_ms", "bar_count", "timeframe", "params"} <= set(m)
    assert m["bar_count"] == len(bars) and m["timeframe"] == "5m"
    ov = p["overlays"]
    assert set(ov) == {"lines", "zones", "horizontal_levels", "markers"}
    for ln in ov["lines"]:
        assert {"id", "name", "color", "lineWidth", "pane", "data"} <= set(ln)
        ts = [pt["time"] for pt in ln["data"]]
        assert ts == sorted(set(ts)), "line times must be strictly increasing"
        assert all(lo_t <= x <= hi_t for x in ts)
        assert all(math.isfinite(pt["value"]) for pt in ln["data"])
        if ln["pane"] == "main":
            assert all(pmin - pad <= pt["value"] <= pmax + pad for pt in ln["data"])
    for z in ov["zones"]:
        assert lo_t <= z["startTime"] <= z["endTime"] <= hi_t
        assert z["topPrice"] >= z["bottomPrice"] and pmin - pad <= z["bottomPrice"] and z["topPrice"] <= pmax + pad
        assert z["fillColor"].startswith("rgba(") and z["borderColor"].startswith("rgba(") and z["label"]
    for lv in ov["horizontal_levels"]:
        assert lv["startTime"] >= lo_t and pmin - pad <= lv["price"] <= pmax + pad
        assert lv["endTime"] is None or lv["startTime"] <= lv["endTime"] <= hi_t
        assert lv["lineStyle"] in ("solid", "dashed", "dotted")
    for mk in ov["markers"]:
        assert lo_t <= mk["time"] <= hi_t
        assert mk["position"] in ("aboveBar", "belowBar", "inBar") and mk["shape"] in (
            "arrowUp", "arrowDown", "circle", "square")


@needs_data
@pytest.mark.parametrize("name", EXAMPLE_NAMES)
def test_example_on_real_data_5m(tmp_path, name, real_bars):
    bars, _ = real_bars
    p = run(tmp_path, EXAMPLES / f"{name}.py", REAL_SOURCE, "5m")
    _check_schema(p, bars)
    assert (tmp_path / "out.json").stat().st_size < 5_000_000
    ov = p["overlays"]
    if name == "ema":
        assert len(ov["lines"]) == 1 and ov["lines"][0]["pane"] == "main" and ov["lines"][0]["name"] == "20 EMA"
        assert len(ov["lines"][0]["data"]) == len(bars) - 19
    if name == "fvg":
        assert 0 < len(ov["zones"]) <= 40
        assert {z["label"] for z in ov["zones"]} <= {"Bullish FVG", "Bearish FVG"}
    if name == "sessions_sweeps":
        assert len(ov["horizontal_levels"]) == 20  # 10 sessions x (high, low)
        ends = [lv["endTime"] for lv in ov["horizontal_levels"]]
        assert ends.count(None) == 2 and ends[-1] is None and ends[-2] is None
        assert all(m["text"] in ("BSL Sweep", "SSL Sweep") for m in ov["markers"])
        bsl = [m for m in ov["markers"] if m["text"] == "BSL Sweep"]
        ssl = [m for m in ov["markers"] if m["text"] == "SSL Sweep"]
        assert bsl and ssl, "expected sweeps over 10 sessions of NQ"
        assert all(m["shape"] == "arrowDown" and m["position"] == "aboveBar" and m["color"] == "#ef4444" for m in bsl)
        assert all(m["shape"] == "arrowUp" and m["position"] == "belowBar" for m in ssl)
    if name == "rsi":
        panes = {ln["pane"] for ln in ov["lines"]}
        assert panes == {"rsi"} and len(ov["lines"]) == 3
        vals = [pt["value"] for pt in ov["lines"][0]["data"]]
        assert min(vals) >= 0 and max(vals) <= 100


@needs_data
def test_overrides_change_output_on_real_data(tmp_path, real_bars):
    a = run(tmp_path, EXAMPLES / "ema.py", REAL_SOURCE, "5m", name="a.json")
    b = run(tmp_path, EXAMPLES / "ema.py", REAL_SOURCE, "5m", extra=["--params-json", '{"length": 50}'], name="b.json")
    assert b["meta"]["params"]["length"] == 50 and b["overlays"]["lines"][0]["name"] == "50 EMA"
    la, lb = a["overlays"]["lines"][0]["data"], b["overlays"]["lines"][0]["data"]
    assert len(la) > len(lb) and la[-1]["value"] != lb[-1]["value"]
    f1 = run(tmp_path, EXAMPLES / "fvg.py", REAL_SOURCE, "5m", name="f1.json")
    f2 = run(tmp_path, EXAMPLES / "fvg.py", REAL_SOURCE, "5m", extra=["--params-json", '{"max_zones": 5}'], name="f2.json")
    assert len(f2["overlays"]["zones"]) == 5 and len(f1["overlays"]["zones"]) > 5
    s2 = run(tmp_path, EXAMPLES / "sessions_sweeps.py", REAL_SOURCE, "5m",
             extra=["--params-json", '{"asia_start_hour": 18, "max_sessions": 3}'], name="s2.json")
    assert len(s2["overlays"]["horizontal_levels"]) == 6


@needs_data
def test_offline_cache_fallback_when_source_missing(tmp_path, monkeypatch):
    """Unmounted drive: a complete cache for exactly that path still serves reads."""
    import shutil
    from workshop.data.dataset import Dataset

    real_cd = wcache.find_source_cache_dir("databento", REAL_SOURCE)
    ghost = tmp_path / "unmounted-drive" / "data"  # never exists
    monkeypatch.setenv("WORKSHOP_CACHE_DIR", str(tmp_path / "cache"))
    dst = wcache.cache_root() / "databento" / wcache.source_hash(ghost)
    dst.mkdir(parents=True)
    for f in ("index.json", "continuous_1m.parquet"):
        shutil.copy(real_cd / f, dst / f)
    ds = Dataset(ghost)
    assert ds.offline
    bars, meta = ds.load("5m")
    assert meta["bar_count"] > 1000
    with pytest.raises(FileNotFoundError):
        Dataset(tmp_path / "other-missing")


@needs_data
def test_unknown_param_on_real_example(tmp_path):
    p = run(tmp_path, EXAMPLES / "ema.py", REAL_SOURCE, "5m", extra=["--params-json", '{"period": 9}'])
    assert "unknown parameter" in p["meta"]["error"] and p["overlays"]["lines"] == []


@needs_data
def test_sessions_on_daily_returns_nothing_not_error(tmp_path):
    p = run(tmp_path, EXAMPLES / "sessions_sweeps.py", REAL_SOURCE, "1D")
    assert p["meta"]["error"] is None and p["overlays"]["horizontal_levels"] == []


# ---------------- demo_all: every overlay kind in one script ----------------

def test_demo_all_describe_merges_prefixed_params(tmp_path):
    out = tmp_path / "d.json"
    assert main(["indicator", "describe", "--script", str(EXAMPLES / "demo_all.py"), "--out", str(out)]) == 0
    d = json.loads(out.read_text())
    assert d["error"] is None
    names = [p["name"] for p in d["params"]]
    assert len(names) == len(set(names)) == 13
    assert {n.split("_")[0] for n in names} == {"ema", "fvg", "sess", "rsi"}
    by = {p["name"]: p for p in d["params"]}
    assert by["rsi_length"]["label"].startswith("RSI:") and by["sess_asia_start_hour"]["type"] == "choice"


@needs_data
def test_demo_all_shows_every_overlay_kind_on_real_data(tmp_path, real_bars):
    bars, _ = real_bars
    p = run(tmp_path, EXAMPLES / "demo_all.py", REAL_SOURCE, "5m")
    _check_schema(p, bars)
    ov = p["overlays"]
    assert {ln["pane"] for ln in ov["lines"]} == {"main", "rsi"} and len(ov["lines"]) == 4
    assert len(ov["zones"]) > 0 and len(ov["horizontal_levels"]) == 20 and len(ov["markers"]) > 0
    assert [lv["endTime"] for lv in ov["horizontal_levels"]].count(None) == 2  # rays to the right edge
    assert len({x["id"] for x in ov["lines"]}) == 4  # ids stay unique after merging
    q = run(tmp_path, EXAMPLES / "demo_all.py", REAL_SOURCE, "5m", name="q.json",
            extra=["--params-json", '{"ema_length": 50, "fvg_max_zones": 5, "sess_max_sessions": 2}'])
    assert q["meta"]["error"] is None and len(q["overlays"]["zones"]) == 5 and len(q["overlays"]["horizontal_levels"]) == 4
    assert q["overlays"]["lines"][0]["name"] == "50 EMA"


def test_demo_all_works_from_a_copied_folder_and_picks_up_sibling_edits(tmp_path, csv_source):
    import shutil
    d = tmp_path / "demo"
    d.mkdir()
    for f in ("demo_all.py", "ema.py", "fvg.py", "sessions_sweeps.py", "rsi.py"):
        shutil.copy(EXAMPLES / f, d / f)
    a = run(tmp_path, d / "demo_all.py", csv_source, "1m")
    assert a["meta"]["error"] is None and a["overlays"]["lines"][0]["name"] == "20 EMA"
    (d / "ema.py").write_text((d / "ema.py").read_text().replace('f"{n} EMA"', 'f"{n} MA"'))
    b = run(tmp_path, d / "demo_all.py", csv_source, "1m", name="b.json")
    assert b["overlays"]["lines"][0]["name"] == "20 MA"  # the sibling is re-read on every run
    (d / "ema.py").unlink()
    c = run(tmp_path, d / "demo_all.py", csv_source, "1m", name="c.json")
    assert "needs ema.py next to it" in c["meta"]["error"]  # clear error, exit code 0


def test_demo_all_sibling_error_points_at_the_sibling_file(tmp_path, csv_source):
    import shutil
    d = tmp_path / "demo"
    d.mkdir()
    for f in ("demo_all.py", "ema.py", "fvg.py", "sessions_sweeps.py", "rsi.py"):
        shutil.copy(EXAMPLES / f, d / f)
    (d / "rsi.py").write_text("PARAMS = {}\ndef compute(df, params):\n    raise RuntimeError('rsi broke')\n")
    p = run(tmp_path, d / "demo_all.py", csv_source, "1m")
    assert "RuntimeError: rsi broke" in p["meta"]["error"] and str(d / "rsi.py") in p["meta"]["error"]
