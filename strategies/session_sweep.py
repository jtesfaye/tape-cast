"""Asia high/low sweep reversal in the New York morning.

Asia session = America/New_York `asia_start_hour`:00 until midnight. In the NY AM window (09:30-12:00 ET) the
strategy waits for a bar that trades beyond the previous Asia session's high/low but CLOSES back inside:
  - high > Asia high and close < Asia high  -> short ("BSL sweep"), stop just above the sweep high
  - low  < Asia low  and close > Asia low   -> long  ("SSL sweep"), stop just below the sweep low
Target = `rr` times the risk. At most one trade per day; any open trade is closed at `exit_hour`:00 ET.

Use on timeframes <= 15m. Params : asia_start_hour (18 or 20), rr, stop_buffer (points), exit_hour (ET), allow_short
Tags   : "AM_Session" plus "BSL_Sweep" / "SSL_Sweep"
"""
import numpy as np
import pandas as pd
from backtesting import Strategy

PARAMS = {
    "asia_start_hour": {"default": 20, "choices": [18, 20], "label": "Asia start (ET hour)"},
    "rr": {"default": 2.0, "min": 0.5, "max": 10, "step": 0.25, "label": "Reward / risk"},
    "stop_buffer": {"default": 1.0, "min": 0, "max": 50, "step": 0.25, "label": "Stop buffer (points)"},
    "exit_hour": {"default": 12, "min": 10, "max": 16, "step": 1, "label": "Close open trade at (ET hour)"},
    "allow_short": {"default": True, "label": "Trade shorts"},
}

AM_START_MIN = 9 * 60 + 30


class SessionSweep(Strategy):
    asia_start_hour = 20
    rr = 2.0
    stop_buffer = 1.0
    exit_hour = 12
    allow_short = True

    def init(self):
        idx = self.data.index  # naive UTC
        local = idx.tz_localize("UTC").tz_convert("America/New_York")
        minute_of_day = (local.hour * 60 + local.minute).to_numpy()
        day = local.normalize().tz_localize(None)
        high, low = np.asarray(self.data.High, "float64"), np.asarray(self.data.Low, "float64")
        in_asia = np.asarray(local.hour >= int(self.asia_start_hour))
        frame = pd.DataFrame({"high": high[in_asia], "low": low[in_asia], "day": day[in_asia]})
        sessions = frame.groupby("day").agg(hi=("high", "max"), lo=("low", "min"))
        prev_day = day - pd.Timedelta(days=1)  # a morning belongs to the evening session of the day before
        self.asia_high = sessions["hi"].reindex(prev_day).to_numpy()
        self.asia_low = sessions["lo"].reindex(prev_day).to_numpy()
        self.in_am = (minute_of_day >= AM_START_MIN) & (minute_of_day < int(self.exit_hour) * 60)
        self.past_exit = (minute_of_day >= int(self.exit_hour) * 60) & (minute_of_day < 17 * 60)
        self.day_key = day.to_numpy()
        self.hi, self.lo, self.cl = high, low, np.asarray(self.data.Close, "float64")
        self.last_trade_day = None

    def next(self):
        i = len(self.data) - 1
        if self.position:
            if self.past_exit[i]:
                self.position.close()
            return
        if self.orders or not self.in_am[i] or self.day_key[i] == self.last_trade_day:
            return
        ah, al = self.asia_high[i], self.asia_low[i]
        if np.isnan(ah) or np.isnan(al):
            return
        c, hi, lo = self.cl[i], self.hi[i], self.lo[i]
        if self.allow_short and hi > ah and c < ah:
            sl = hi + self.stop_buffer
            self.sell(sl=sl, tp=c - self.rr * (sl - c), tag=("AM_Session", "BSL_Sweep"))
            self.last_trade_day = self.day_key[i]
        elif lo < al and c > al:
            sl = lo - self.stop_buffer
            self.buy(sl=sl, tp=c + self.rr * (c - sl), tag=("AM_Session", "SSL_Sweep"))
            self.last_trade_day = self.day_key[i]
