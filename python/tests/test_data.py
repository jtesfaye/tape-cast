import json
import shutil
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from workshop.cli import main
from workshop.data.databento_loader import select_front_month
from workshop.data.dataset import Dataset
from workshop.data.generic_loader import load_generic, parse_time_arg
from workshop.data.resample import resample

REAL_DIR = Path("/Volumes/My Passport/HistoricalData/NQ-5-Year_data-per-day/GLBX-20261202-SXPDMNKRXE")


@pytest.fixture(autouse=True)
def _cache(tmp_path, monkeypatch):
    monkeypatch.setenv("WORKSHOP_CACHE_DIR", str(tmp_path / "cache"))


def ts(s: str) -> int:
    return int(pd.Timestamp(s, tz="UTC").timestamp())


def mk(times, o=None):
    n = len(times)
    o = o if o is not None else list(range(100, 100 + n))
    return pd.DataFrame({
        "time": [ts(t) for t in times],
        "open": [float(x) for x in o],
        "high": [float(x) + 2 for x in o],
        "low": [float(x) - 2 for x in o],
        "close": [float(x) + 1 for x in o],
        "volume": [10] * n,
    })


def test_resample_5m_ohlcv():
    df = mk([f"2024-03-01 10:0{i}" for i in range(7)])
    out = resample(df, "5m")
    assert out["time"].tolist() == [ts("2024-03-01 10:00"), ts("2024-03-01 10:05")]
    r = out.iloc[0]
    assert (r.open, r.high, r.low, r.close, r.volume) == (100, 106, 98, 105, 50)
    assert out.iloc[1].volume == 20


def test_resample_drops_empty_bins_and_1h():
    df = mk(["2024-03-01 10:00", "2024-03-01 13:30"])
    out = resample(df, "1h")
    assert out["time"].tolist() == [ts("2024-03-01 10:00"), ts("2024-03-01 13:00")]


def test_resample_4h_ny_session_alignment():
    # January = EST (UTC-5): 18:00 NY = 23:00 UTC; bins 23,03,07,11,15,19 UTC
    df = mk(["2024-01-08 23:00", "2024-01-09 02:59", "2024-01-09 03:00", "2024-01-09 14:59",
             "2024-01-09 15:00"])
    out = resample(df, "4h")
    assert out["time"].tolist() == [ts("2024-01-08 23:00"), ts("2024-01-09 03:00"),
                                    ts("2024-01-09 11:00"), ts("2024-01-09 15:00")]
    # July = EDT (UTC-4): session start 22:00 UTC
    df = mk(["2024-07-08 22:00", "2024-07-09 01:59", "2024-07-09 02:00"])
    out = resample(df, "4h")
    assert out["time"].tolist() == [ts("2024-07-08 22:00"), ts("2024-07-09 02:00")]


def test_resample_1d_trading_day():
    # Sun 18:00 NY (23:00 UTC) .. Mon 17:00 NY belong to Monday's trade date
    df = mk(["2024-01-07 23:00", "2024-01-08 21:59", "2024-01-08 23:00", "2024-01-09 20:00"])
    out = resample(df, "1D")
    assert out["time"].tolist() == [ts("2024-01-08 00:00"), ts("2024-01-09 00:00")]
    assert out.iloc[0].volume == 20


def test_15s_rejected():
    with pytest.raises(ValueError, match="source data is 1-minute; 15s unavailable"):
        resample(mk(["2024-01-08 23:00"]), "15s")


def test_spread_filter_and_front_month():
    rows = []
    for i in range(3):
        for sym, vol in [("NQH4", 5), ("NQM4", 100), ("NQH4-NQM4", 9999)]:
            rows.append({"time": i, "open": 1.0, "high": 2.0, "low": 1.0, "close": 1.5,
                         "volume": vol, "symbol": sym})
    rows.append({"time": 9, "open": 0.0, "high": 2.0, "low": 1.0, "close": 1.5, "volume": 100000,
                 "symbol": "NQU4"})  # non-positive price dropped before volume ranking
    out = select_front_month(pd.DataFrame(rows))
    assert set(out["symbol"]) == {"NQM4"} and len(out) == 3


def test_csv_loader_formats(tmp_path):
    base = pd.Timestamp("2024-03-01 10:00", tz="UTC")
    for name, tcol in [("iso", ["2024-03-01 10:00:00", "2024-03-01 10:01:00"]),
                       ("sec", [int(base.timestamp()), int(base.timestamp()) + 60]),
                       ("ms", [int(base.timestamp() * 1e3), int(base.timestamp() * 1e3) + 60000]),
                       ("ns", [int(base.timestamp() * 1e9), int(base.timestamp() * 1e9) + 60 * 10**9])]:
        p = tmp_path / f"{name}.csv"
        pd.DataFrame({"Timestamp": tcol, "Open": [1, 2], "High": [3, 4], "Low": [0.5, 1], "Close": [2, 3]}
                     ).to_csv(p, index=False)
        df = load_generic(p)
        assert df["time"].tolist() == [int(base.timestamp()), int(base.timestamp()) + 60], name
        assert df["volume"].tolist() == [0, 0]


def test_load_start_end_inclusive_and_max_bars_truncation(tmp_path):
    """`load` filters on inclusive epoch seconds and, past max_bars, keeps the newest bars.

    The chart's custom range converts America/Chicago CME session dates into these epochs.
    """
    p = tmp_path / "win.csv"
    t0 = 1_700_000_000 - (1_700_000_000 % 60)  # minute-aligned, so 1m resample keeps each bar
    n = 8
    times = [t0 + i * 60 for i in range(n)]
    pd.DataFrame({
        "time": times,
        "open": [10.0] * n,
        "high": [11.0] * n,
        "low": [9.0] * n,
        "close": [10.5] * n,
        "volume": [1] * n,
    }).to_csv(p, index=False)
    ds = Dataset(p)
    start, end = times[1], times[5]
    bars, meta = ds.load("1m", start=start, end=end, max_bars=100)
    assert bars["time"].tolist() == times[1:6]
    assert (meta["start"], meta["end"], meta["truncated"], meta["bar_count"]) == (start, end, False, 5)
    capped, cap_meta = ds.load("1m", start=start, end=end, max_bars=2)
    assert cap_meta["truncated"] is True and cap_meta["bar_count"] == 2
    assert capped["time"].tolist() == times[4:6]
    assert (cap_meta["first_time"], cap_meta["last_time"]) == (times[4], times[5])
    empty, empty_meta = ds.load("1m", start=times[5], end=times[1], max_bars=100)
    assert len(empty) == 0 and empty_meta["bar_count"] == 0 and empty_meta["truncated"] is False


def test_csv_cli_roundtrip(tmp_path):
    p = tmp_path / "x.csv"
    t = pd.date_range("2024-03-01 10:00", periods=10, freq="1min", tz="UTC")
    pd.DataFrame({"time": t.strftime("%Y-%m-%dT%H:%M:%S"), "open": 1.0, "high": 2.0, "low": 0.5,
                  "close": 1.5, "volume": 3}).to_csv(p, index=False)
    out = tmp_path / "o.json"
    assert main(["load", "--source", str(p), "--timeframe", "5m", "--out", str(out)]) == 0
    d = json.loads(out.read_text())
    assert d["meta"]["bar_count"] == 2 and d["bars"][0][5] == 15
    assert main(["load", "--source", str(p), "--timeframe", "15s", "--out", str(out)]) == 1
    assert parse_time_arg("2024-03-01T10:00:00") == parse_time_arg("1709287200000")


@pytest.mark.skipif(not REAL_DIR.exists(), reason="data volume not mounted")
def test_real_roll_days(tmp_path):
    src = tmp_path / "src"
    src.mkdir()
    for d in ("20240308", "20240311", "20240313", "20240314", "20240315"):
        shutil.copy(REAL_DIR / f"glbx-mdp3-{d}.ohlcv-1m.dbn.zst", src)
    (src / "._glbx-mdp3-20240313.ohlcv-1m.dbn.zst").write_bytes(b"junk")  # AppleDouble ignored
    ds = Dataset(src)
    bars, meta = ds.load("1m", start=0)
    assert meta["bar_count"] > 1000
    assert bars["time"].is_monotonic_increasing and bars["time"].is_unique
    for c in ("open", "high", "low", "close"):
        assert bars[c].between(10000, 30000).all()
    assert (bars["high"] >= bars[["open", "close"]].max(axis=1)).all()
    assert (bars["low"] <= bars[["open", "close"]].min(axis=1)).all()
    full = pd.read_parquet(ds.combined_path)
    day = full[(full["time"] >= ts("2024-03-14")) & (full["time"] < ts("2024-03-15"))]
    assert set(day["symbol"]) == {"NQM4"}
    # by volume the roll H4->M4 happens on 2024-03-11 (not on the 13th..15th)
    assert ds.info()["roll_dates"] == [["2024-03-11", "NQH4", "NQM4"]]
    # warm second open hits the cache
    assert Dataset(src).load("5m", start=0)[1]["bar_count"] > 100
    assert np.all(np.diff(Dataset(src).load("1D", start=0)[0]["time"]) > 0)
