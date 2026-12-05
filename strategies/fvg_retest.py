"""Fair value gap retest: enter when price comes back into a fresh 3-candle FVG and the gap holds.

Gap definition (bars i-2, i-1, i):  bullish if low[i] > high[i-2]  (zone = high[i-2] .. low[i]);
                                    bearish if high[i] < low[i-2]  (zone = high[i] .. low[i-2]).
A bullish zone is retested when a later bar's low trades into it while that bar still closes above the zone's
bottom (it held) -> long. Bearish mirrored -> short. The stop goes `stop_buffer` points beyond the far edge of
the gap, the target is `rr` times the risk. A zone is used once, expires after `max_age` bars, and is dropped if price
closes through it. One position at a time.

Params : min_gap     - smallest gap (points) worth trading
         max_age     - bars a zone stays valid
         rr          - reward / risk
         stop_buffer - points beyond the gap's far edge for the stop
         allow_short - also trade bearish gaps
Tags   : "FVG_Entry"
"""
import numpy as np
from backtesting import Strategy

PARAMS = {
    "min_gap": {"default": 3.0, "min": 0.25, "max": 200, "step": 0.25, "label": "Min gap (points)"},
    "max_age": {"default": 60, "min": 3, "max": 1000, "step": 1, "label": "Zone lifetime (bars)"},
    "rr": {"default": 2.0, "min": 0.5, "max": 10, "step": 0.25, "label": "Reward / risk"},
    "stop_buffer": {"default": 1.0, "min": 0, "max": 50, "step": 0.25, "label": "Stop buffer (points)"},
    "allow_short": {"default": True, "label": "Trade shorts"},
}


class FvgRetest(Strategy):
    min_gap = 3.0
    max_age = 60
    rr = 2.0
    stop_buffer = 1.0
    allow_short = True

    def init(self):
        high, low = np.asarray(self.data.High, "float64"), np.asarray(self.data.Low, "float64")
        n = len(high)
        # per bar: the gap COMPLETED on that bar (nan otherwise)
        self.bull_top = np.full(n, np.nan)
        self.bull_bot = np.full(n, np.nan)
        self.bear_top = np.full(n, np.nan)
        self.bear_bot = np.full(n, np.nan)
        if n >= 3:
            bull = np.flatnonzero(low[2:] - high[:-2] >= self.min_gap) + 2
            self.bull_top[bull], self.bull_bot[bull] = low[bull], high[bull - 2]
            bear = np.flatnonzero(low[:-2] - high[2:] >= self.min_gap) + 2
            self.bear_top[bear], self.bear_bot[bear] = low[bear - 2], high[bear]
        self.hi, self.lo, self.cl = high, low, np.asarray(self.data.Close, "float64")
        self.zones = []  # [direction (+1 bull / -1 bear), top, bottom, born_bar]

    def next(self):
        i = len(self.data) - 1
        if not np.isnan(self.bull_top[i]):
            self.zones.append([1, self.bull_top[i], self.bull_bot[i], i])
        if not np.isnan(self.bear_top[i]):
            self.zones.append([-1, self.bear_top[i], self.bear_bot[i], i])
        c, lo, hi = self.cl[i], self.lo[i], self.hi[i]
        # drop expired zones and zones price has closed through
        self.zones = [
            z for z in self.zones
            if i - z[3] <= self.max_age and not (z[0] > 0 and c < z[2]) and not (z[0] < 0 and c > z[1])
        ]
        if self.position or self.orders:
            return
        for z in reversed(self.zones):  # newest first
            direction, top, bottom, born = z
            if born == i:
                continue
            if direction > 0 and lo <= top and c > bottom:
                sl = bottom - self.stop_buffer
                self.buy(sl=sl, tp=c + self.rr * (c - sl), tag="FVG_Entry")
            elif direction < 0 and self.allow_short and hi >= bottom and c < top:
                sl = top + self.stop_buffer
                self.sell(sl=sl, tp=c - self.rr * (sl - c), tag="FVG_Entry")
            else:
                continue
            self.zones.remove(z)
            break
