"""Backtest runner: contract, NQ economics (hand-computed), rolls, errors, params, equity."""
import json
import math
import re
import subprocess
import sys
import textwrap
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from workshop.backtest import economics as ec
from workshop.backtest.economics import BacktestConfig, ConfigError, TradeRec
from workshop.backtest.engine import (
    StrategyError, derive_exit_reason, find_strategy, make_strategy, roll_bar_indices, run_on_frame,
)
from workshop.backtest.runner import run_backtest, run_config_file
from workshop.cli import main
from workshop.data import cache as wcache
from workshop.indicators.runner import bars_to_frame

REPO = Path(__file__).resolve().parents[2]
STRATEGIES = REPO / "strategies"
REAL_SOURCE = "/Volumes/My Passport/HistoricalData/NQ-5-Year_data-per-day/GLBX-20261202-SXPDMNKRXE"

# bars: (open, high, low, close)
D1 = [
    (100, 101, 99, 100), (100, 101, 99, 100), (100, 101, 99, 100),  # 0-2 flat
    (100, 105, 99.5, 104), (104, 111, 103, 110),  # 3 entry bar (open 100); 4 tp 110 hit
    (110, 111, 109, 110), (110, 110, 100, 101),
    (101, 102, 100, 101), (101, 102, 95, 96), (96, 97, 95, 96), (96, 97, 95, 96), (96, 97, 95, 96),
]
T0 = int(pd.Timestamp("2024-03-01 14:00", tz="UTC").timestamp())

ORDER_STRATEGY = '''
from backtesting import Strategy

PARAMS = {
    "bar": {"default": 2, "min": 0, "max": 500},
    "side": {"default": "long", "choices": ["long", "short"]},
    "size": {"default": 1, "min": 1, "max": 50},
    "sl": 0.0,
    "tp": 0.0,
}


class S(Strategy):
    bar = 2
    side = "long"
    size = 1
    sl = 0.0
    tp = 0.0

    def init(self):
        pass

    def next(self):
        if len(self.data) - 1 == self.bar and not self.position:
            kw = {}
            if self.sl:
                kw["sl"] = self.sl
            if self.tp:
                kw["tp"] = self.tp
            (self.buy if self.side == "long" else self.sell)(size=int(self.size), tag="T1", **kw)
'''


def make_csv(tmp_path: Path, rows, name="d.csv") -> Path:
    t = pd.date_range("2024-03-01 14:00", periods=len(rows), freq="1min", tz="UTC")
    df = pd.DataFrame(rows, columns=["open", "high", "low", "close"])
    df.insert(0, "time", t.strftime("%Y-%m-%dT%H:%M:%S"))
    df["volume"] = 1
    p = tmp_path / name
    df.to_csv(p, index=False)
    return p


def script(tmp_path: Path, body: str, name="strat.py") -> Path:
    p = tmp_path / name
    p.write_text(textwrap.dedent(body))
    return p


def cfg(source: Path, strategy: Path, **over) -> dict:
    return {"strategy": str(strategy), "source": str(source), "timeframe": "1m", **over}


@pytest.fixture
def d1(tmp_path):
    return make_csv(tmp_path, D1)


@pytest.fixture
def order_strategy(tmp_path):
    return script(tmp_path, ORDER_STRATEGY, "order_strategy.py")


def run(source, strategy, **over):
    return run_backtest(cfg(source, strategy, **over))


# ------------------------------------------------------------------ USD math, hand computed

def test_long_tp_hand_computed(d1, order_strategy):
    """buy 2 @ open 100 (bar 3), tp 110 hit on bar 4.
    fills: entry 100.25, exit 109.75 (1 tick slippage each side) -> 9.5 pts x 2 x $20 = $380, commission 2 x $4.50 = $9
    -> net $371; slippage cost 2 x $5 x 2 sides... = 2*0.25*2*20 = $20."""
    r = run(d1, order_strategy, params={"size": 2, "sl": 95, "tp": 110})
    assert r["meta"]["error"] is None
    t = r["trades"][0]
    assert (t["id"], t["side"], t["size"], t["tags"]) == ("T-001", "LONG", 2, ["T1"])
    assert t["entry_time"] == T0 + 3 * 60 and t["exit_time"] == T0 + 4 * 60
    assert (t["entry_price"], t["exit_price"]) == (100.25, 109.75)
    assert (t["stop_loss"], t["take_profit"]) == (95.0, 110.0)
    assert (t["pnl_points"], t["gross_pnl"], t["commission"], t["slippage"], t["pnl"]) == (9.5, 380.0, 9.0, 20.0, 371.0)
    assert (t["exit_reason"], t["bars_held"]) == ("tp", 2)
    s = r["summary"]
    assert (s["net_pnl"], s["win_rate"], s["total_trades"], s["max_drawdown"]) == (371.0, 1.0, 1, 0.0)
    assert s["profit_factor"] is None and any("profit_factor is null" in n for n in r["meta"]["notes"])
    assert s["commissions"] == 9.0 and s["slippage_cost"] == 20.0 and s["ending_equity"] == 50371.0


def test_equity_curve_is_mark_to_market_in_usd(d1, order_strategy):
    r = run(d1, order_strategy, params={"size": 2, "sl": 95, "tp": 110})
    eq = r["equity_curve"]
    assert [p["time"] for p in eq] == [T0 + i * 60 for i in range(len(D1))]
    vals = [p["value"] for p in eq]
    # flat at $50,000; bar 3 open: 2 x $20 x (104 - 100.25) - half the round-turn commission (4.5) = +145.5;
    # bar 4: the trade is closed -> capital + net pnl 371
    assert vals[:3] == [50000.0] * 3 and vals[3] == 50145.5 and vals[4:] == [50371.0] * (len(D1) - 4)


def test_long_stop_loss_same_bar_and_losing_stats(d1, order_strategy):
    """buy @ open 110 on bar 6, sl 105 hit on the same bar: fills 110.25 / 104.75 = -5.5 pts = -$110, -$4.50 -> -$114.50."""
    r = run(d1, order_strategy, params={"bar": 5, "sl": 105, "tp": 130})
    t = r["trades"][0]
    assert (t["exit_reason"], t["bars_held"], t["stop_loss"], t["take_profit"]) == ("sl", 1, 105.0, 130.0)
    assert (t["entry_price"], t["exit_price"], t["pnl_points"], t["pnl"]) == (110.25, 104.75, -5.5, -114.5)
    s = r["summary"]
    assert (s["net_pnl"], s["win_rate"], s["profit_factor"], s["max_drawdown"]) == (-114.5, 0.0, 0.0, -114.5)
    assert s["max_dd_pct"] == pytest.approx(-114.5 / 50000 * 100, abs=1e-3)


def test_short_trades_tp_and_end_of_data(d1, order_strategy):
    """short @ 110 (bar 6): entry fill 109.75. tp 96 hit on bar 8 -> exit fill 96.25 => 13.5 pts, $270 - $4.50 = $265.50."""
    tp = run(d1, order_strategy, params={"bar": 5, "side": "short", "sl": 111, "tp": 96}).get("trades")[0]
    assert (tp["side"], tp["exit_reason"], tp["exit_time"], tp["pnl"]) == ("SHORT", "tp", T0 + 8 * 60, 265.5)
    assert (tp["entry_price"], tp["exit_price"]) == (109.75, 96.25)
    # no tp reached: Backtesting.py finalizes at the LAST bar's open (96) -> same prices, exit_reason "end"
    end = run(d1, order_strategy, params={"bar": 5, "side": "short", "sl": 111, "tp": 90})["trades"][0]
    assert (end["exit_reason"], end["exit_time"], end["pnl"]) == ("end", T0 + 11 * 60, 265.5)


def test_contracts_scale_pnl_and_default_size_comes_from_config(d1, tmp_path):
    strat = script(tmp_path, """
        from backtesting import Strategy

        class Buyer(Strategy):
            def init(self):
                pass

            def next(self):
                if len(self.data) - 1 == 2:
                    self.buy(sl=95, tp=110)  # no size -> the configured contracts
        """, "buyer.py")
    one = run(d1, strat)["trades"][0]
    three = run(d1, strat, contracts=3)["trades"][0]
    assert (one["size"], three["size"]) == (1, 3)
    assert three["pnl"] == pytest.approx(3 * 190.0 - 3 * 4.5)  # 9.5 pts x $20 = $190 per contract
    assert three["commission"] == 13.5 and three["slippage"] == 30.0


def test_custom_economics_other_instrument(d1, order_strategy):
    """MNQ-like: $2/pt, 0.25 tick, $0.62 per contract, no slippage."""
    r = run(d1, order_strategy, params={"size": 4, "sl": 95, "tp": 110}, point_value=2, commission_per_contract=0.62,
            slippage_ticks=0, capital=10_000)
    t = r["trades"][0]
    assert (t["entry_price"], t["exit_price"]) == (100.0, 110.0)
    assert t["pnl"] == pytest.approx(10 * 4 * 2 - 0.62 * 4) and r["summary"]["starting_capital"] == 10_000
    assert r["equity_curve"][0]["value"] == 10_000


def test_equity_matches_backtesting_py_equity_when_costs_are_zero(d1, order_strategy):
    """Independent check of the MTM reconstruction: (Backtesting.py equity in points - cash) x $20 + capital."""
    from workshop.backtest._btimport import import_backtesting

    r = run(d1, order_strategy, params={"size": 2, "sl": 95, "tp": 110}, commission_per_contract=0, slippage_ticks=0)
    bt = import_backtesting()
    df = pd.read_csv(d1, parse_dates=["time"]).rename(columns=str.capitalize).set_index("Time")
    df.index = df.index.tz_localize(None)

    class Plain(bt.Strategy):
        def init(self):
            pass

        def next(self):
            if len(self.data) - 1 == 2:
                self.buy(size=2, sl=95, tp=110)

    stats = bt.Backtest(df, Plain, cash=ec.BT_CASH, commission=0, finalize_trades=True).run()
    theirs = (stats["_equity_curve"]["Equity"].to_numpy() - ec.BT_CASH) * ec.POINT_VALUE + 50_000
    ours = np.array([p["value"] for p in r["equity_curve"]])
    assert np.allclose(ours, theirs, atol=1e-6), (ours, theirs)


# ------------------------------------------------------------------ contract shape

NUM = (int, float)


def check_contract(r: dict, bar_times: set[int] | None = None) -> None:
    json.dumps(r, allow_nan=False)  # strict JSON
    assert set(r) >= {"summary", "equity_curve", "trades", "meta"}
    s = r["summary"]
    for k in ("net_pnl", "win_rate", "max_drawdown"):
        assert isinstance(s[k], NUM) and not isinstance(s[k], bool) and math.isfinite(s[k]), k
    assert s["profit_factor"] is None or (isinstance(s["profit_factor"], NUM) and math.isfinite(s["profit_factor"]))
    assert isinstance(s["total_trades"], int) and s["total_trades"] == len(r["trades"])
    assert 0 <= s["win_rate"] <= 1 and s["max_drawdown"] <= 0
    times = [p["time"] for p in r["equity_curve"]]
    assert all(isinstance(t, int) for t in times) and times == sorted(set(times))
    assert all(isinstance(p["value"], float) and math.isfinite(p["value"]) for p in r["equity_curve"])
    for i, t in enumerate(r["trades"], start=1):
        assert re.fullmatch(r"T-\d{3,}", t["id"]) and t["id"] == f"T-{i:03d}"
        assert t["side"] in ("LONG", "SHORT")
        for k in ("entry_time", "exit_time", "size", "bars_held"):
            assert isinstance(t[k], int), k
        for k in ("entry_price", "exit_price", "pnl", "pnl_points"):
            assert isinstance(t[k], NUM) and math.isfinite(t[k]), k
        for k in ("stop_loss", "take_profit"):
            assert t[k] is None or isinstance(t[k], NUM)
        assert isinstance(t["tags"], list) and all(isinstance(x, str) for x in t["tags"])
        assert t["exit_reason"] in ("sl", "tp", "signal", "end", "roll")
        assert t["entry_time"] <= t["exit_time"] and t["size"] >= 1
        if bar_times is not None:
            assert t["entry_time"] in bar_times and t["exit_time"] in bar_times
    assert abs(sum(t["pnl"] for t in r["trades"]) - s["net_pnl"]) < 0.05


def test_contract_shape_and_types(d1, order_strategy):
    r = run(d1, order_strategy, params={"size": 2, "sl": 95, "tp": 110})
    check_contract(r, {T0 + i * 60 for i in range(len(D1))})
    m = r["meta"]
    assert m["strategy"] == "S" and m["error"] is None and m["bar_count"] == len(D1) and m["timeframe"] == "1m"
    assert m["params"] == {"bar": 2, "side": "long", "size": 2, "sl": 95.0, "tp": 110.0}
    assert {p["name"] for p in m["params_schema"]} == {"bar", "side", "size", "sl", "tp"}
    assert m["assumptions"]["point_value"] == 20.0 and m["assumptions"]["commission_per_contract_round_turn"] == 4.5
    for k in ("load_ms", "run_ms", "total_ms"):
        assert isinstance(m[k], int) and m[k] >= 0


def test_no_trades_is_a_valid_empty_result(d1, order_strategy):
    r = run(d1, order_strategy, params={"bar": 400})
    check_contract(r)
    assert r["summary"]["total_trades"] == 0 and r["summary"]["net_pnl"] == 0.0 and r["trades"] == []
    assert [p["value"] for p in r["equity_curve"]] == [50000.0] * len(D1)
    assert any("no trades" in n for n in r["meta"]["notes"])


# ------------------------------------------------------------------ rolls

ROLL_ROWS = [(100, 101, 99, 100)] * 3 + [(100, 102, 99, 101), (101, 102, 100, 101),  # 3,4 (4 = last pre-roll bar)
             (200, 202, 199, 201), (201, 203, 200, 202), (202, 203, 201, 202), (202, 203, 201, 202), (202, 203, 201, 202)]


def test_open_position_is_force_closed_before_a_roll_and_repriced(tmp_path, order_strategy):
    csv = make_csv(tmp_path, ROLL_ROWS)
    roll = T0 + 5 * 60  # the new contract starts at bar 5 (price jumps 101 -> 200)
    r = run(csv, order_strategy, params={"sl": 50, "tp": 300}, roll_times=[roll])
    t = r["trades"][0]
    assert t["exit_reason"] == "roll" and r["meta"]["roll_closes"] == 1
    assert t["exit_time"] == T0 + 4 * 60  # the last bar BEFORE the roll, not the jump bar
    assert t["entry_time"] == T0 + 3 * 60 and t["entry_price"] == 100.25
    assert t["exit_price"] == 100.75  # bar 4 close 101 minus one tick of slippage: the 100-point gap is NOT counted
    assert t["pnl_points"] == 0.5 and t["pnl"] == 10.0 - 4.5
    check_contract(r)


def test_roll_handling_off_keeps_the_trade_through_the_gap(tmp_path, order_strategy):
    csv = make_csv(tmp_path, ROLL_ROWS)
    r = run(csv, order_strategy, params={"sl": 50, "tp": 300}, roll_times=[T0 + 5 * 60], force_close_on_roll=False)
    t = r["trades"][0]
    assert t["exit_reason"] == "end" and t["exit_time"] == T0 + 9 * 60 and t["pnl_points"] > 90


def test_strategy_does_not_trade_on_the_roll_bar_and_flat_rolls_are_harmless(tmp_path):
    csv = make_csv(tmp_path, ROLL_ROWS)
    strat = script(tmp_path, """
        from backtesting import Strategy

        class Always(Strategy):
            def init(self):
                pass

            def next(self):
                if not self.position and not self.orders:
                    self.buy()
        """, "always.py")
    r = run(csv, strat, roll_times=[T0 + 5 * 60])
    assert all(not (t["entry_time"] <= T0 + 4 * 60 < t["exit_time"]) for t in r["trades"])  # nothing spans the roll
    roll_trades = [t for t in r["trades"] if t["exit_reason"] == "roll"]
    assert len(roll_trades) <= 1 and all(t["exit_time"] == T0 + 4 * 60 for t in roll_trades)
    flat = run(csv, strat, roll_times=[T0 + 5 * 60, T0 + 5 * 60 + 3600])  # second roll is after the data: ignored
    check_contract(flat)


def test_roll_bar_indices_only_inside_the_data():
    times = np.array([100, 160, 220, 280, 340])
    assert roll_bar_indices(times, [220]) == ({1}, {2})
    assert roll_bar_indices(times, [50, 100, 400]) == (set(), set())  # before / at the first bar / after the last
    assert roll_bar_indices(times, None) == (set(), set())


# ------------------------------------------------------------------ params and sizing

def test_params_are_injected_as_class_attributes_and_overrides_are_validated(d1, order_strategy):
    base = run(d1, order_strategy, params={"sl": 95, "tp": 110})["trades"][0]
    assert base["size"] == 1  # PARAMS default
    big = run(d1, order_strategy, params={"size": "7", "sl": 95, "tp": 110})["trades"][0]  # string coerced to int
    assert big["size"] == 7
    for bad, needle in (({"size": 0}, "below min"), ({"nope": 1}, "unknown parameter"), ({"side": "up"}, "not one of")):
        r = run(d1, order_strategy, params=bad)
        assert needle in r["meta"]["error"] and "ParamError" in r["meta"]["error"], bad
        assert r["summary"]["total_trades"] == 0 and r["trades"] == [] and r["equity_curve"] == []
        assert len(r["meta"]["params_schema"]) == 5  # schema still reported


def test_contracts_can_be_a_strategy_param(d1, tmp_path):
    strat = script(tmp_path, """
        from backtesting import Strategy

        PARAMS = {"contracts": {"default": 4, "min": 1, "max": 20}}


        class C(Strategy):
            def init(self):
                pass

            def next(self):
                if len(self.data) - 1 == 2:
                    self.buy()
        """, "c.py")
    assert run(d1, strat)["trades"][0]["size"] == 4
    assert run(d1, strat, params={"contracts": 2}, contracts=9)["trades"][0]["size"] == 2


def test_fractional_and_zero_sizes_are_rejected_with_a_clear_error(d1, tmp_path):
    for size in ("0.5", "2.5", "0", "-1"):
        s = script(tmp_path, f"""
            from backtesting import Strategy

            class F(Strategy):
                def init(self):
                    pass

                def next(self):
                    if len(self.data) - 1 == 2:
                        self.buy(size={size})
            """, f"frac{size}.py")
        r = run(d1, s)
        assert "whole number of contracts" in r["meta"]["error"], size
        assert str(s) in r["meta"]["error"]  # the user's file is in the traceback


def test_contracts_config_must_be_a_whole_number():
    for bad in (0, 0.5, -1, True, "2"):
        with pytest.raises(ConfigError, match="contracts"):
            BacktestConfig.from_dict({"strategy": "s.py", "source": "d", "contracts": bad})


# ------------------------------------------------------------------ strategy discovery

def test_strategy_selection(d1, tmp_path):
    none = script(tmp_path, "x = 1\n", "none.py")
    assert "no backtesting.Strategy subclass" in run(d1, none)["meta"]["error"]
    two = script(tmp_path, """
        from backtesting import Strategy

        class A(Strategy):
            def init(self): pass
            def next(self): pass

        class B(Strategy):
            def init(self): pass
            def next(self):
                if len(self.data) - 1 == 2:
                    self.buy(sl=95)
        """, "two.py")
    assert "found 2 Strategy subclasses" in run(d1, two)["meta"]["error"]
    exported = script(tmp_path, Path(two).read_text() + "\nSTRATEGY = B\n", "exported.py")
    r = run(d1, exported)
    assert r["meta"]["error"] is None and r["meta"]["strategy"] == "B" and r["summary"]["total_trades"] == 1
    bad = script(tmp_path, "STRATEGY = 5\n", "badexport.py")
    assert "STRATEGY must be a backtesting.Strategy subclass" in run(d1, bad)["meta"]["error"]


def test_imported_strategy_base_classes_are_not_mistaken_for_the_strategy(d1, tmp_path):
    helper = tmp_path / "basehelper.py"
    helper.write_text("from backtesting import Strategy\n\nclass Base(Strategy):\n    def init(self): pass\n    def next(self): pass\n")
    s = script(tmp_path, """
        from basehelper import Base

        class Mine(Base):
            def next(self):
                if len(self.data) - 1 == 2:
                    self.buy()
        """, "usesbase.py")
    r = run(d1, s)
    assert r["meta"]["error"] is None and r["meta"]["strategy"] == "Mine"


# ------------------------------------------------------------------ errors

def test_syntax_error_has_file_and_line(d1, tmp_path):
    s = script(tmp_path, "from backtesting import Strategy\n\nclass X(Strategy):\n    def init(self):\n        x = (1,\n", "syn.py")
    r = run(d1, s)
    err = r["meta"]["error"]
    assert "SyntaxError" in err and str(s) in err and re.search(r'File "[^"]*syn\.py", line \d+', err)
    assert r["summary"]["total_trades"] == 0 and r["equity_curve"] == [] and r["trades"] == []
    check_contract(r)


def test_exception_in_next_reports_the_users_line(d1, tmp_path):
    s = script(tmp_path, """
        from backtesting import Strategy

        class Boom(Strategy):
            def init(self):
                pass

            def next(self):
                if len(self.data) - 1 == 3:
                    raise RuntimeError("strategy bug")
        """, "boom.py")
    err = run(d1, s)["meta"]["error"]
    assert "RuntimeError: strategy bug" in err
    assert re.search(rf'File "{re.escape(str(s))}", line 10, in next', err)


def test_strategy_that_calls_sys_exit_is_a_script_error(d1, tmp_path):
    s = script(tmp_path, "import sys\nfrom backtesting import Strategy\n\nclass X(Strategy):\n    def init(self):\n        sys.exit(3)\n    def next(self): pass\n", "ex.py")
    assert "SystemExit" in run(d1, s)["meta"]["error"]


def test_cli_exit_codes_and_error_output(d1, order_strategy, tmp_path, capsys):
    out = tmp_path / "o.json"
    conf = tmp_path / "c.json"
    conf.write_text(json.dumps(cfg(d1, order_strategy, params={"size": 2, "sl": 95, "tp": 110})))
    assert main(["backtest", "run", "--config", str(conf), "--out", str(out)]) == 0
    status = json.loads(capsys.readouterr().out.strip().splitlines()[-1])
    assert status["ok"] is True and status["trades"] == 1 and status["net_pnl"] == 371.0 and status["out"] == str(out)
    check_contract(json.loads(out.read_text()))
    # script error -> still exit 0, error in the file
    broken = script(tmp_path, "def (:\n", "broken.py")
    conf.write_text(json.dumps(cfg(d1, broken)))
    assert main(["backtest", "run", "--config", str(conf), "--out", str(out)]) == 0
    assert json.loads(capsys.readouterr().out.strip().splitlines()[-1])["ok"] is False
    assert "SyntaxError" in json.loads(out.read_text())["meta"]["error"]
    # runner/config failures -> non-zero
    for body in (
        "{not json", json.dumps(cfg(d1, tmp_path / "missing.py")), json.dumps(cfg(tmp_path / "nodata.csv", order_strategy)),
        json.dumps({**cfg(d1, order_strategy), "contracts": 0.5}), json.dumps({**cfg(d1, order_strategy), "bogus": 1}),
        json.dumps({**cfg(d1, order_strategy), "timeframe": "15s"}), json.dumps([1, 2]),
    ):
        conf.write_text(body)
        assert main(["backtest", "run", "--config", str(conf), "--out", str(out)]) == 1, body
    assert main(["backtest", "run", "--config", str(tmp_path / "nope.json")]) == 1


def test_relative_paths_in_a_config_file_resolve_next_to_it(d1, order_strategy, tmp_path):
    d = tmp_path / "proj"
    d.mkdir()
    (d / "s.py").write_text(order_strategy.read_text())
    (d / "data.csv").write_text(d1.read_text())
    (d / "c.json").write_text(json.dumps({"strategy": "s.py", "source": "data.csv", "timeframe": "1m", "out": "result.json",
                                          "params": {"sl": 95, "tp": 110}}))
    payload, out = run_config_file(str(d / "c.json"))
    assert payload["summary"]["total_trades"] == 1
    assert Path(out) == d.resolve() / "result.json" and (d / "result.json").is_file()  # next to the config, not the cwd


# ------------------------------------------------------------------ economics unit tests

def test_apply_costs_long_and_short():
    c = BacktestConfig.from_dict({"strategy": "s", "source": "d"})
    lg = ec.apply_costs(TradeRec(0, 3, 1, 2, 100.0, 110.0), c)
    assert (lg.entry_fill, lg.exit_fill, lg.pnl_points, lg.gross_usd, lg.commission, lg.pnl) == (100.25, 109.75, 9.5, 380.0, 9.0, 371.0)
    sh = ec.apply_costs(TradeRec(0, 3, -1, 1, 110.0, 96.0), c)
    assert (sh.entry_fill, sh.exit_fill, sh.pnl_points, sh.pnl) == (109.75, 96.25, 13.5, 265.5)
    flat = ec.apply_costs(TradeRec(0, 1, 1, 1, 100.0, 100.0), c)  # scratch trade still pays 2 ticks + commission
    assert flat.pnl == -(0.5 * 20) - 4.5 and flat.slippage_usd == 10.0


def test_build_equity_hand_computed():
    c = BacktestConfig.from_dict({"strategy": "s", "source": "d", "capital": 1000, "commission_per_contract": 2, "slippage_ticks": 0,
                                  "point_value": 10})
    close = np.array([10.0, 11.0, 12.0, 11.0, 11.0])
    a = ec.apply_costs(TradeRec(1, 3, 1, 1, 10.5, 11.5), c)  # long 1 from bar 1 (fill 10.5) to bar 3 (fill 11.5)
    assert a.pnl == pytest.approx(10 - 2)
    eq = ec.build_equity(close, [a], c)
    # bar1: 10*(11-10.5) - 1 = 4 ; bar2: 10*(12-10.5) - 1 = 14 ; bar3: realized 8 ; bar4: 8
    assert eq.tolist() == pytest.approx([1000, 1004, 1014, 1008, 1008])


def test_downsample_keeps_extremes_and_stays_ordered():
    rng = np.random.default_rng(3)
    n = 40_000
    vals = np.cumsum(rng.normal(0, 5, n)) + 50_000
    times = np.arange(n) * 60 + 1_700_000_000
    pts = ec.downsample_equity(times, vals, 5000)
    assert len(pts) <= 5000
    ts = [p["time"] for p in pts]
    assert ts == sorted(set(ts)) and ts[0] == times[0] and ts[-1] == times[-1]
    got = [p["value"] for p in pts]
    assert max(got) == pytest.approx(vals.max(), abs=0.01) and min(got) == pytest.approx(vals.min(), abs=0.01)
    small = ec.downsample_equity(times[:100], vals[:100], 5000)
    assert len(small) == 100 and ec.downsample_equity(np.array([]), np.array([])) == []


def test_large_equity_is_downsampled_in_a_real_run(tmp_path, order_strategy):
    n = 12_000
    close = 100 + np.sin(np.arange(n) / 50) * 5
    rows = [(c, c + 1, c - 1, c) for c in close]
    csv = make_csv(tmp_path, rows)
    strat = script(tmp_path, """
        from backtesting import Strategy

        class Flip(Strategy):
            def init(self): pass
            def next(self):
                if not self.position and len(self.data) % 40 == 0:
                    self.buy(sl=self.data.Close[-1] - 3, tp=self.data.Close[-1] + 3)
        """, "flip.py")
    r = run(csv, strat)
    assert r["summary"]["bars"] == n and 2 <= len(r["equity_curve"]) <= ec.MAX_EQUITY_POINTS
    assert len(r["equity_curve"]) < n
    check_contract(r)
    # the downsampled curve still contains the global min and max of the full equity
    vals = [p["value"] for p in r["equity_curve"]]
    assert r["summary"]["max_drawdown"] <= 0 and min(vals) <= r["summary"]["starting_capital"] <= max(vals) + abs(r["summary"]["net_pnl"])


def test_summary_stats_hand_computed():
    c = BacktestConfig.from_dict({"strategy": "s", "source": "d", "capital": 1000, "commission_per_contract": 0, "slippage_ticks": 0,
                                  "point_value": 1})
    trades = [ec.apply_costs(TradeRec(0, 1, 1, 1, 10.0, 20.0), c), ec.apply_costs(TradeRec(2, 3, 1, 1, 20.0, 15.0), c),
              ec.apply_costs(TradeRec(4, 5, 1, 1, 15.0, 17.0), c)]  # +10, -5, +2
    close = np.array([10.0, 20.0, 20.0, 15.0, 15.0, 17.0])
    eq = ec.build_equity(close, trades, c)
    s, notes = ec.summarize(trades, eq, np.arange(6) * 60 + 1_700_000_000, c)
    assert (s["net_pnl"], s["total_trades"], s["winning_trades"], s["losing_trades"]) == (7.0, 3, 2, 1)
    assert s["win_rate"] == pytest.approx(2 / 3, abs=1e-6) and s["profit_factor"] == 2.4  # 12 / 5
    assert s["gross_profit"] == 12.0 and s["gross_loss"] == -5.0 and s["max_drawdown"] == -5.0
    assert s["best_trade"] == 10.0 and s["worst_trade"] == -5.0 and notes == []


def test_exit_reason_derivation_including_gaps():
    f = derive_exit_reason
    assert f(1, 95, 95, 110, 5, 20, 1) == "sl" and f(1, 94, 95, 110, 5, 20, 1) == "sl"  # gapped through the stop
    assert f(1, 110, 95, 110, 5, 20, 1) == "tp" and f(-1, 90, 110, 90, 5, 20, 1) == "tp" and f(-1, 111, 110, 90, 5, 20, 1) == "sl"
    assert f(1, 100, None, None, 19, 20, 100) == "end" and f(1, 100, None, None, 7, 20, 100) == "signal"


# ------------------------------------------------------------------ bokeh-free import, describe

def test_backtesting_imports_without_bokeh_and_plot_is_disabled():
    code = ("import sys; from workshop.backtest._btimport import import_backtesting; bt = import_backtesting(); "
            "assert 'bokeh' not in sys.modules, 'bokeh was imported'; assert hasattr(bt, 'Backtest'); "
            "import backtesting._plotting as p\n"
            "try:\n    p.plot()\nexcept RuntimeError as e:\n    print('disabled:', e)\n")
    out = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, timeout=120)
    assert out.returncode == 0, out.stderr
    assert "disabled" in out.stdout


def test_describe_works_for_strategy_scripts_and_rejects_non_scripts(tmp_path):
    for name in ("ema_cross", "fvg_retest", "session_sweep"):
        out = tmp_path / f"{name}.json"
        assert main(["indicator", "describe", "--script", str(STRATEGIES / f"{name}.py"), "--out", str(out)]) == 0
        d = json.loads(out.read_text())
        assert d["error"] is None and d["params"], name
        assert all(set(p) == {"name", "default", "type", "min", "max", "step", "choices", "label"} for p in d["params"])
    neither = script(tmp_path, "PARAMS = {}\n", "neither.py")
    out = tmp_path / "n.json"
    assert main(["indicator", "describe", "--script", str(neither), "--out", str(out)]) == 0
    assert "compute(df, params)" in json.loads(out.read_text())["error"] and "Strategy" in json.loads(out.read_text())["error"]


def test_find_strategy_and_make_strategy_directly():
    import types

    from workshop.backtest._btimport import import_backtesting

    bt = import_backtesting()

    class Mine(bt.Strategy):
        k = 1

        def init(self): ...
        def next(self): ...

    mod = types.ModuleType("m")
    Mine.__module__ = "m"
    mod.Mine = Mine
    assert find_strategy(mod) is Mine
    cls = make_strategy(Mine, {"k": 5}, 3, frozenset({10}))
    assert cls.__name__ == "Mine" and cls.k == 5 and cls.contracts == 3 and issubclass(cls, Mine)
    with pytest.raises(ValueError, match="contracts"):
        make_strategy(Mine, {"contracts": 1.5}, 1, frozenset())
    with pytest.raises(StrategyError):
        find_strategy(types.ModuleType("empty"))


# ------------------------------------------------------------------ real data (cache) + examples

def _have_cache() -> bool:
    d = wcache.find_source_cache_dir("databento", REAL_SOURCE)
    return bool(d and (d / "continuous_1m.parquet").exists())


needs_data = pytest.mark.skipif(not _have_cache(), reason="no cached NQ dataset (./cache) available")


@needs_data
def test_roll_boundaries_from_the_dataset_are_utc_midnights():
    from workshop.indicators.frames import roll_boundaries

    rolls = roll_boundaries(REAL_SOURCE)
    assert len(rolls) >= 10 and rolls == sorted(rolls) and all(r % 86400 == 0 for r in rolls)


@needs_data
@pytest.mark.parametrize("name", ["ema_cross", "fvg_retest", "session_sweep"])
def test_example_strategies_on_real_5m_data(name, capsys):
    from workshop.indicators.frames import FrameCache

    cache = FrameCache()
    r = run_backtest({"strategy": str(STRATEGIES / f"{name}.py"), "source": REAL_SOURCE, "timeframe": "5m"}, cache)
    assert r["meta"]["error"] is None, r["meta"]["error"]
    df, *_ = cache.get(REAL_SOURCE, "5m", None, None, 300_000)
    check_contract(r, set(df["time"].astype(int)))
    s, m = r["summary"], r["meta"]
    assert s["total_trades"] > 5 and m["bar_count"] > 20_000
    # equity ends where the trades say it should
    assert r["equity_curve"][-1]["value"] - s["starting_capital"] == pytest.approx(s["net_pnl"], abs=0.05)
    # no trade spans a contract roll (the window contains one in September)
    from workshop.indicators.frames import roll_boundaries

    for roll in roll_boundaries(REAL_SOURCE):
        assert not any(t["entry_time"] < roll <= t["exit_time"] for t in r["trades"])
    assert m["total_ms"] < 20_000
    reasons = {t["exit_reason"] for t in r["trades"]}
    if name == "fvg_retest":
        assert "roll" in reasons  # a position was open at the September roll and got closed before it
    tagset = {tag for t in r["trades"] for tag in t["tags"]}
    expect = {"ema_cross": {"EMA_Cross"}, "fvg_retest": {"FVG_Entry"}, "session_sweep": {"AM_Session"}}[name]
    assert expect <= tagset
    with capsys.disabled():
        print(f"\n[strategy] {name}: trades={s['total_trades']} net=${s['net_pnl']:,.2f} win={s['win_rate']:.3f} "
              f"pf={s['profit_factor']} maxdd=${s['max_drawdown']:,.2f} run_ms={m['run_ms']} total_ms={m['total_ms']} "
              f"exits={ {x: sum(t['exit_reason'] == x for t in r['trades']) for x in sorted(reasons)} }")


@needs_data
def test_chart_window_parameters_are_honoured(tmp_path):
    from workshop.data.dataset import Dataset

    bars, meta = Dataset(REAL_SOURCE).load("15m")
    cfg_ = {"strategy": str(STRATEGIES / "ema_cross.py"), "source": REAL_SOURCE, "timeframe": "15m",
            "start": int(bars["time"].iloc[100]), "end": int(bars["time"].iloc[2100])}
    r = run_backtest(cfg_)
    assert r["meta"]["bar_count"] == 2001 and r["summary"]["start_time"] == cfg_["start"] and r["summary"]["end_time"] == cfg_["end"]
    assert all(cfg_["start"] <= t["entry_time"] <= cfg_["end"] for t in r["trades"])
