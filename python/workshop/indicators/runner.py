"""Indicator runner (Phase 2).

Planned behaviour:
  1. Import the user's indicator script from a path.
  2. Read its module-level ``PARAMS`` dict (defaults; UI overrides merged in).
  3. Call ``compute(df, params)`` -> overlays dict (lines, zones,
     horizontal_levels, markers) per SPEC section 4.1.
  4. Write ``indicator_output.json`` with ``meta`` (script_name,
     execution_ms, error/traceback) and ``overlays``.
"""


def run_indicator(script_path: str, data_path: str, params: dict | None = None) -> dict:
    raise NotImplementedError("Phase 2")
