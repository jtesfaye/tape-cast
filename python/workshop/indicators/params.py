"""PARAMS parsing and override coercion for indicator scripts.

A script's module-level ``PARAMS`` dict maps parameter names to either

* a plain value (``"length": 20``) -> type inferred (bool/int/float/str), or
* a spec dict (``"length": {"default": 20, "min": 2, "max": 200, "step": 1, "label": "EMA length"}``
  or ``"session": {"default": "london", "choices": ["asia", "london", "ny"]}``).

Spec keys: ``default`` (required), ``type`` (int|float|bool|str|choice; inferred when
omitted, ``choice`` when ``choices`` is given), ``min``, ``max``, ``step``, ``choices``, ``label``.
"""
from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any

TYPES = ("int", "float", "bool", "str", "choice")
_SPEC_KEYS = {"default", "type", "min", "max", "step", "choices", "label"}


class ParamError(ValueError):
    """Invalid PARAMS declaration or invalid override value."""


@dataclass
class ParamSpec:
    name: str
    default: Any
    type: str
    min: float | None = None
    max: float | None = None
    step: float | None = None
    choices: list | None = None
    label: str | None = None

    def to_dict(self) -> dict:
        return {"name": self.name, "default": self.default, "type": self.type, "min": self.min,
                "max": self.max, "step": self.step, "choices": self.choices,
                "label": self.label or self.name}


def _infer(v: Any, name: str) -> str:
    if isinstance(v, bool):
        return "bool"
    if isinstance(v, int):
        return "int"
    if isinstance(v, float):
        return "float"
    if isinstance(v, str):
        return "str"
    raise ParamError(f"PARAMS[{name!r}]: unsupported default {v!r} ({type(v).__name__}); "
                     "use int, float, bool or str")


def _num(v: Any, name: str, key: str) -> float:
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v):
        raise ParamError(f"PARAMS[{name!r}]: {key} must be a finite number, got {v!r}")
    return v


def parse_params(raw: Any) -> list[ParamSpec]:
    if raw is None:
        return []
    if not isinstance(raw, dict):
        raise ParamError(f"PARAMS must be a dict, got {type(raw).__name__}")
    specs: list[ParamSpec] = []
    for name, v in raw.items():
        if not isinstance(name, str) or not name:
            raise ParamError(f"PARAMS keys must be non-empty strings, got {name!r}")
        if not isinstance(v, dict):
            specs.append(ParamSpec(name, v, _infer(v, name)))
            continue
        unknown = set(v) - _SPEC_KEYS
        if unknown:
            raise ParamError(f"PARAMS[{name!r}]: unknown keys {sorted(unknown)}; allowed: {sorted(_SPEC_KEYS)}")
        if "default" not in v:
            raise ParamError(f"PARAMS[{name!r}]: spec dict needs a 'default'")
        default = v["default"]
        choices = v.get("choices")
        if choices is not None:
            if not isinstance(choices, (list, tuple)) or not choices:
                raise ParamError(f"PARAMS[{name!r}]: choices must be a non-empty list")
            choices = list(choices)
            if default not in choices:
                raise ParamError(f"PARAMS[{name!r}]: default {default!r} not in choices {choices}")
        ptype = v.get("type") or ("choice" if choices else _infer(default, name))
        if ptype not in TYPES:
            raise ParamError(f"PARAMS[{name!r}]: type must be one of {TYPES}, got {ptype!r}")
        if ptype == "choice" and not choices:
            raise ParamError(f"PARAMS[{name!r}]: type 'choice' needs choices")
        spec = ParamSpec(name, default, ptype, choices=choices, label=v.get("label"))
        if ptype in ("int", "float"):
            for k in ("min", "max", "step"):
                if v.get(k) is not None:
                    setattr(spec, k, _num(v[k], name, k))
            if spec.step is not None and spec.step <= 0:
                raise ParamError(f"PARAMS[{name!r}]: step must be > 0")
            if spec.min is not None and spec.max is not None and spec.min > spec.max:
                raise ParamError(f"PARAMS[{name!r}]: min > max")
        specs.append(spec)
        spec.default = coerce(spec, default)  # the default itself must be valid
    return specs


def coerce(spec: ParamSpec, value: Any) -> Any:
    n, t = spec.name, spec.type
    out: Any
    if t == "bool":
        if isinstance(value, bool):
            out = value
        elif isinstance(value, str) and value.strip().lower() in ("true", "1", "yes", "on"):
            out = True
        elif isinstance(value, str) and value.strip().lower() in ("false", "0", "no", "off"):
            out = False
        elif isinstance(value, int) and value in (0, 1):
            out = bool(value)
        else:
            raise ParamError(f"param {n!r}: expected a boolean, got {value!r}")
        return out
    if t in ("int", "float"):
        if isinstance(value, bool):
            raise ParamError(f"param {n!r}: expected a number, got {value!r}")
        try:
            f = float(value)
        except (TypeError, ValueError):
            raise ParamError(f"param {n!r}: expected a number, got {value!r}") from None
        if not math.isfinite(f):
            raise ParamError(f"param {n!r}: must be finite, got {value!r}")
        if t == "int":
            if f != int(f):
                raise ParamError(f"param {n!r}: expected an integer, got {value!r}")
            out = int(f)
        else:
            out = f
        if spec.min is not None and out < spec.min:
            raise ParamError(f"param {n!r}: {out} is below min {spec.min}")
        if spec.max is not None and out > spec.max:
            raise ParamError(f"param {n!r}: {out} is above max {spec.max}")
        return out
    if t == "str":
        if not isinstance(value, str):
            raise ParamError(f"param {n!r}: expected a string, got {value!r}")
        return value
    # choice
    assert spec.choices is not None
    if value in spec.choices and not isinstance(value, bool):
        return spec.choices[spec.choices.index(value)]
    for c in spec.choices:
        if str(c) == str(value):
            return c
    raise ParamError(f"param {n!r}: {value!r} is not one of {spec.choices}")


def effective_params(specs: list[ParamSpec], overrides: dict | None) -> dict:
    """Defaults merged with type-coerced overrides. Unknown override keys are an error."""
    overrides = overrides or {}
    by_name = {s.name: s for s in specs}
    unknown = [k for k in overrides if k not in by_name]
    if unknown:
        raise ParamError(f"unknown parameter(s) {unknown}; this script defines {sorted(by_name)}")
    return {s.name: coerce(s, overrides[s.name]) if s.name in overrides else s.default for s in specs}
