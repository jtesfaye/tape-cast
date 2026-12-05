"""Combined demo: EMA + fair value gaps + Asia sessions/sweeps + RSI in ONE script.

Shows every overlay kind at once, which makes it handy to try the chart: a line on the main pane, zones,
horizontal rays (the latest session's levels extend to the right edge), sweep markers, and an RSI sub-pane.

How it works: it loads its sibling example scripts (ema.py, fvg.py, sessions_sweeps.py, rsi.py from the same
folder) by file path, merges their PARAMS under a prefix (`ema_length`, `fvg_min_gap`, `sess_max_sessions`,
`rsi_length`, ...), calls each `compute` with its own slice of the parameters and concatenates the results.
It is also a template for composing your own indicators out of smaller ones.

Output : lines (EMA on "main", RSI + guides on "rsi"), zones, horizontal_levels, markers.
Params : every parameter of the four scripts, prefixed with ema_ / fvg_ / sess_ / rsi_.
Note   : the siblings are re-read from disk on every run, so editing ema.py etc. updates this chart too.
"""
import types
from pathlib import Path

_HERE = Path(__file__).resolve().parent
# (module file stem, parameter prefix, label prefix)
_PARTS = [("ema", "ema", "EMA"), ("fvg", "fvg", "FVG"), ("sessions_sweeps", "sess", "Sessions"), ("rsi", "rsi", "RSI")]


def _load(stem):
    """Compile a sibling script fresh (no bytecode cache) so edits are always picked up."""
    path = _HERE / f"{stem}.py"
    if not path.is_file():
        raise FileNotFoundError(f"demo_all.py needs {path.name} next to it (looked in {_HERE})")
    mod = types.ModuleType(f"_demo_{stem}")
    mod.__file__ = str(path)
    exec(compile(path.read_text(encoding="utf-8"), str(path), "exec"), mod.__dict__)
    return mod


_MODULES = {stem: _load(stem) for stem, _, _ in _PARTS}


def _spec(value, label):
    """Normalize a PARAMS entry (plain value or spec dict) into a spec dict with a prefixed label."""
    spec = dict(value) if isinstance(value, dict) else {"default": value}
    spec["label"] = f"{label}: {spec.get('label') or ''}".rstrip(": ")
    return spec


PARAMS = {
    f"{prefix}_{name}": _spec(value, label)
    for stem, prefix, label in _PARTS
    for name, value in getattr(_MODULES[stem], "PARAMS", {}).items()
}


def compute(df, params):
    merged = {"lines": [], "zones": [], "horizontal_levels": [], "markers": []}
    for stem, prefix, _ in _PARTS:
        own = {k[len(prefix) + 1:]: v for k, v in params.items() if k.startswith(prefix + "_")}
        result = _MODULES[stem].compute(df, own) or {}
        for key in merged:
            merged[key].extend(result.get(key) or [])
    return merged
