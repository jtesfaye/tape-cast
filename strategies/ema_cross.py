"""EMA cross: long when the fast EMA crosses above the slow EMA, short when it crosses below.

Every entry carries an ATR-based stop loss and take profit (so the chart can draw the risk/reward box). An opposite
cross while in a trade closes it and reverses.

Params : fast        - fast EMA length (bars of the active timeframe)
         slow        - slow EMA length
         atr_len     - ATR length for the stop / target distance
         sl_atr      - stop distance in ATRs
         tp_atr      - target distance in ATRs
         allow_short - also trade the short side
Sizing : the number of contracts comes from the run config (default 1); pass `size=` (whole contracts) to override.
Tags   : "EMA_Cross"
"""
import numpy as np
import pandas as pd
from backtesting import Strategy

PARAMS = {
    "fast": {"default": 9, "min": 2, "max": 100, "step": 1, "label": "Fast EMA"},
    "slow": {"default": 21, "min": 3, "max": 300, "step": 1, "label": "Slow EMA"},
    "atr_len": {"default": 14, "min": 2, "max": 100, "step": 1, "label": "ATR length"},
    "sl_atr": {"default": 1.5, "min": 0.25, "max": 10, "step": 0.25, "label": "Stop (ATRs)"},
    "tp_atr": {"default": 3.0, "min": 0.25, "max": 20, "step": 0.25, "label": "Target (ATRs)"},
    "allow_short": {"default": True, "label": "Trade shorts"},
}


def ema(values, n):
    return pd.Series(values).ewm(span=int(n), adjust=False).mean().to_numpy()


def atr(high, low, close, n):
    high, low, close = (np.asarray(a, dtype="float64") for a in (high, low, close))
    prev = np.concatenate(([close[0]], close[:-1]))
    tr = np.maximum(high - low, np.maximum(np.abs(high - prev), np.abs(low - prev)))
    return pd.Series(tr).ewm(alpha=1.0 / int(n), adjust=False, min_periods=int(n)).mean().to_numpy()


class EmaCross(Strategy):
    fast = 9
    slow = 21
    atr_len = 14
    sl_atr = 1.5
    tp_atr = 3.0
    allow_short = True

    def init(self):
        close = self.data.Close
        self.ema_fast = self.I(ema, close, self.fast, name=f"EMA{self.fast}", overlay=True)
        self.ema_slow = self.I(ema, close, self.slow, name=f"EMA{self.slow}", overlay=True)
        self.atr = self.I(atr, self.data.High, self.data.Low, close, self.atr_len, name="ATR")

    def next(self):
        a = self.atr[-1]
        if np.isnan(a):
            return
        price = self.data.Close[-1]
        up = self.ema_fast[-2] <= self.ema_slow[-2] and self.ema_fast[-1] > self.ema_slow[-1]
        down = self.ema_fast[-2] >= self.ema_slow[-2] and self.ema_fast[-1] < self.ema_slow[-1]
        if up:
            if self.position.is_short:
                self.position.close()
            if not self.position.is_long:
                self.buy(sl=price - self.sl_atr * a, tp=price + self.tp_atr * a, tag="EMA_Cross")
        elif down:
            if self.position.is_long:
                self.position.close()
            if self.allow_short and not self.position.is_short:
                self.sell(sl=price + self.sl_atr * a, tp=price - self.tp_atr * a, tag="EMA_Cross")
