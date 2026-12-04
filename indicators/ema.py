"""Exponential moving average (default 20) drawn on the main price pane.

Output : one line overlay ("20 EMA") on pane "main".
Params : length  - EMA length (bars of the active timeframe)
         color   - line color (any CSS color)
Notes  : exponential smoothing with adjust=False; the first `length - 1` bars are
         dropped as warm-up. Computed on the bars currently loaded in the chart.
"""

PARAMS = {
    "length": {"default": 20, "min": 2, "max": 500, "step": 1, "label": "EMA length"},
    "color": {"default": "#3b82f6", "label": "Line color"},
}


def compute(df, params):
    n = params["length"]
    ema = df["close"].ewm(span=n, adjust=False).mean().iloc[n - 1:]
    return {
        "lines": [
            {
                "id": f"ema_{n}",
                "name": f"{n} EMA",
                "color": params["color"],
                "lineWidth": 2,
                "pane": "main",
                "data": ema,  # pandas Series with a UTC DatetimeIndex is fine
            }
        ]
    }
