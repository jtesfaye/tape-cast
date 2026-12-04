"""3-candle Fair Value Gaps (imbalances) as zones.

Definition (candles c1, c2, c3 = bars i-2, i-1, i):
  bullish FVG: low[c3] > high[c1]  -> zone from high[c1] (bottom) to low[c3] (top)
  bearish FVG: high[c3] < low[c1]  -> zone from high[c3] (bottom) to low[c1] (top)
The zone starts at the middle candle c2 and extends right until it is filled (see
`fill_on`) or `max_bars` bars have passed, whichever comes first (unfilled zones
that are still young extend to the last loaded bar).

Output : zones, green (bullish) / red (bearish) with rgba fill + border. Filled
         zones are drawn fainter. Only the last `max_zones` zones are returned so
         the payload stays small.
Params : min_gap     - ignore gaps smaller than this many price points
         max_bars    - max number of bars a zone extends
         max_zones   - keep only the most recent N zones
         fill_on     - "full": price trades through the far edge of the gap;
                       "touch": price trades into the gap at all
         show_filled - also show zones that were already filled
"""
import numpy as np

PARAMS = {
    "min_gap": {"default": 1.0, "min": 0, "max": 1000, "step": 0.25, "label": "Min gap (points)"},
    "max_bars": {"default": 200, "min": 5, "max": 5000, "step": 5, "label": "Max bars to extend"},
    "max_zones": {"default": 40, "min": 1, "max": 500, "step": 1, "label": "Keep last N zones"},
    "fill_on": {"default": "full", "choices": ["full", "touch"], "label": "Filled when price"},
    "show_filled": {"default": True, "label": "Show filled gaps"},
}

BULL = ("rgba(16, 185, 129, {a})", "rgba(16, 185, 129, 0.6)", "Bullish FVG", "bull")
BEAR = ("rgba(239, 68, 68, {a})", "rgba(239, 68, 68, 0.6)", "Bearish FVG", "bear")


def compute(df, params):
    h, l, t = df["high"].to_numpy(), df["low"].to_numpy(), df["time"].to_numpy()
    n = len(df)
    if n < 3:
        return {"zones": []}
    max_bars, min_gap, full = params["max_bars"], params["min_gap"], params["fill_on"] == "full"

    found = []  # (start_idx_of_c2, end_idx, filled, top, bottom, style)
    bull_gap = l[2:] - h[:-2]  # >0 => bullish gap at bar i = k + 2
    bear_gap = l[:-2] - h[2:]  # >0 => bearish gap
    for gap, style in ((bull_gap, BULL), (bear_gap, BEAR)):
        for k in np.nonzero((gap > 0) & (gap >= min_gap))[0]:
            i = k + 2
            if style is BULL:
                top, bottom = l[i], h[i - 2]
            else:
                top, bottom = l[i - 2], h[i]
            hi = min(i + max_bars, n - 1)
            seg = slice(i + 1, hi + 1)
            if style is BULL:
                hit = l[seg] <= (bottom if full else top)
            else:
                hit = h[seg] >= (top if full else bottom)
            if hit.size and hit.any():
                end, filled = i + 1 + int(np.argmax(hit)), True
            else:
                end, filled = hi, False
            found.append((i - 1, end, filled, float(top), float(bottom), style))

    found.sort(key=lambda z: z[0])
    if not params["show_filled"]:
        found = [z for z in found if not z[2]]
    zones = []
    for start, end, filled, top, bottom, (fill, border, label, tag) in found[-params["max_zones"]:]:
        zones.append({
            "id": f"fvg_{tag}_{int(t[start])}",
            "label": label,
            "startTime": int(t[start]),
            "endTime": int(t[end]),
            "topPrice": top,
            "bottomPrice": bottom,
            "fillColor": fill.format(a=0.08 if filled else 0.18),
            "borderColor": border,
        })
    return {"zones": zones}
