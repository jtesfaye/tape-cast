"""Relative Strength Index (Wilder smoothing) in its own pane with guide lines.

Output : line "RSI(n)" on pane "rsi" plus dashed overbought / oversold guide lines
         (constant-value lines spanning the loaded bars) in the same pane.
Params : length     - RSI period (default 14)
         overbought - upper guide (default 70)
         oversold   - lower guide (default 30)
"""
import numpy as np
import pandas as pd

PARAMS = {
    "length": {"default": 14, "min": 2, "max": 200, "step": 1, "label": "RSI length"},
    "overbought": {"default": 70, "min": 50, "max": 99, "step": 1, "label": "Overbought"},
    "oversold": {"default": 30, "min": 1, "max": 50, "step": 1, "label": "Oversold"},
}


def compute(df, params):
    n = params["length"]
    delta = df["close"].diff()
    gain = delta.clip(lower=0.0)
    loss = (-delta).clip(lower=0.0)
    avg_gain = gain.ewm(alpha=1.0 / n, adjust=False, min_periods=n).mean()
    avg_loss = loss.ewm(alpha=1.0 / n, adjust=False, min_periods=n).mean()
    with np.errstate(divide="ignore", invalid="ignore"):
        rsi = 100.0 - 100.0 / (1.0 + avg_gain / avg_loss)
    rsi = rsi.where(avg_loss != 0, 100.0).where(avg_gain.notna())  # no losses -> 100; warm-up -> NaN

    ends = [df.index[0], df.index[-1]] if len(df) else []

    def guide(gid, name, level, color):
        return {
            "id": gid, "name": name, "color": color, "lineWidth": 1, "pane": "rsi",
            "lineStyle": "dashed",  # optional extension, see indicators/README.md
            "data": pd.Series([level] * len(ends), index=ends, dtype="float64"),
        }

    return {
        "lines": [
            {"id": f"rsi_{n}", "name": f"RSI({n})", "color": "#a78bfa", "lineWidth": 2,
             "pane": "rsi", "data": rsi},
            guide("rsi_ob", f"Overbought {params['overbought']}", params["overbought"], "#ef4444"),
            guide("rsi_os", f"Oversold {params['oversold']}", params["oversold"], "#10b981"),
        ]
    }
