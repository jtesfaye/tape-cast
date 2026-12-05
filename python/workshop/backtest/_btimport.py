"""Import Backtesting.py WITHOUT its bokeh plotting stack.

`backtesting/backtesting.py` does `from ._plotting import plot` at import time, which pulls in bokeh (several
seconds on this machine). Backtest Workshop never plots (results are rendered by the app), so a small stub module
takes the place of `backtesting._plotting` before the package is imported. Calling `Backtest.plot()` then raises a
clear error instead of drawing. The pinned version (see pyproject.toml) is the one this was verified against; if
the stub ever stops working the normal import is used as a fallback.
"""
from __future__ import annotations

import sys
import types

_STUB = "backtesting._plotting"


def _disabled(*_a, **_k):
    raise RuntimeError("Backtest.plot() is disabled in Backtest Workshop: results are rendered by the app")


def import_backtesting():
    """Return the `backtesting` module (importing it lazily, bokeh-free when possible)."""
    mod = sys.modules.get("backtesting")
    if mod is not None and hasattr(mod, "Backtest"):
        return mod
    if _STUB not in sys.modules:
        stub = types.ModuleType(_STUB)
        stub.plot = _disabled
        stub.plot_heatmaps = _disabled
        stub.set_bokeh_output = lambda *a, **k: None
        sys.modules[_STUB] = stub
        try:
            import backtesting  # noqa: F401

            return sys.modules["backtesting"]
        except Exception:
            # incompatible version: undo the stub and use the regular (bokeh) import
            sys.modules.pop(_STUB, None)
            for name in [n for n in sys.modules if n == "backtesting" or n.startswith("backtesting.")]:
                sys.modules.pop(name, None)
    import backtesting

    return backtesting
