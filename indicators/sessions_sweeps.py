"""Asia session high/low as horizontal levels, plus liquidity-sweep markers.

Asia session = America/New_York `asia_start_hour`:00 until midnight (00:00 ET).
For each session the high and low become horizontal levels starting at the session
start; the most recent session's levels have endTime = null (they extend to the right
edge), earlier ones end where the next session starts.

Sweeps (checked on the bars after a session ends, up to the next session's start):
  BSL sweep: a bar trades above the Asia high but closes back below it
             -> red arrowDown above the bar, text "BSL Sweep"
  SSL sweep: a bar trades below the Asia low but closes back above it
             -> green arrowUp below the bar, text "SSL Sweep"
Only the first sweep of each level per session is marked.

Use on timeframes <= 1h (4h / 1D bars cannot resolve the session; they return nothing).

Params : asia_start_hour - 18 or 20 (ET)
         max_sessions    - number of most recent sessions to show
         show_sweeps     - draw the sweep markers
"""
import numpy as np
import pandas as pd

PARAMS = {
    "asia_start_hour": {"default": 20, "choices": [18, 20], "label": "Asia start (ET hour)"},
    "max_sessions": {"default": 10, "min": 1, "max": 200, "step": 1, "label": "Sessions to show"},
    "show_sweeps": {"default": True, "label": "Show sweep markers"},
}

HIGH_COLOR, LOW_COLOR = "#f59e0b", "#38bdf8"
BSL_COLOR, SSL_COLOR = "#ef4444", "#10b981"


def compute(df, params):
    n = len(df)
    if n < 2 or df.index.to_series().diff().median() > pd.Timedelta(hours=1):
        return {"horizontal_levels": [], "markers": []}
    h, l, c, t = (df[k].to_numpy() for k in ("high", "low", "close", "time"))
    local = df.index.tz_convert("America/New_York").tz_localize(None)
    in_session = np.asarray(local.hour >= params["asia_start_hour"])
    pos = np.nonzero(in_session)[0]
    if pos.size == 0:
        return {"horizontal_levels": [], "markers": []}

    sub = pd.DataFrame({"day": local.normalize()[pos], "pos": pos, "high": h[pos], "low": l[pos]})
    sess = sub.groupby("day", sort=True).agg(
        first=("pos", "min"), last=("pos", "max"), high=("high", "max"), low=("low", "min")
    )
    sess = sess.iloc[-params["max_sessions"]:]
    firsts = sess["first"].to_numpy()

    levels, markers = [], []
    cols = zip(sess.index, sess["first"].astype(int), sess["last"].astype(int), sess["high"], sess["low"])
    for k, (day, first, last, s_high, s_low) in enumerate(cols):
        start_t = int(t[first])
        is_last = k == len(sess) - 1
        end_t = None if is_last else int(t[firsts[k + 1]])
        tag = day.strftime("%Y%m%d")
        for name, price, color in (("Asia High", s_high, HIGH_COLOR), ("Asia Low", s_low, LOW_COLOR)):
            levels.append({
                "id": f"{name.lower().replace(' ', '_')}_{tag}", "label": name, "price": float(price),
                "startTime": start_t, "endTime": end_t, "color": color, "lineStyle": "dashed",
            })
        if not params["show_sweeps"]:
            continue
        a = last + 1
        b = n if is_last else int(firsts[k + 1])
        if a >= b:
            continue
        bsl = np.nonzero((h[a:b] > s_high) & (c[a:b] < s_high))[0]
        if bsl.size:
            markers.append({"time": int(t[a + bsl[0]]), "position": "aboveBar", "shape": "arrowDown",
                            "color": BSL_COLOR, "text": "BSL Sweep"})
        ssl = np.nonzero((l[a:b] < s_low) & (c[a:b] > s_low))[0]
        if ssl.size:
            markers.append({"time": int(t[a + ssl[0]]), "position": "belowBar", "shape": "arrowUp",
                            "color": SSL_COLOR, "text": "SSL Sweep"})
    return {"horizontal_levels": levels, "markers": markers}
