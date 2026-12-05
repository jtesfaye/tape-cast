import type { ParamMap, ParamSpecInfo, ParamValue } from '@shared/types'

/** Slider/number step: the declared one, else 1 for ints and 0.01 for floats. */
export function stepFor(spec: ParamSpecInfo): number {
  return spec.step ?? (spec.type === 'int' ? 1 : 0.01)
}

/**
 * Parse what the user typed into a number field. Returns null while the text is not (yet) a valid number
 * (e.g. "", "-", "1e"), so the field can keep the user's text without firing a run. Valid numbers are clamped
 * to [min, max] and rounded to an integer for int params.
 */
export function parseNumberInput(spec: ParamSpecInfo, raw: string): number | null {
  const t = raw.trim()
  if (t === '' || !/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t)) return null
  let n = Number(t)
  if (!Number.isFinite(n)) return null
  if (spec.type === 'int') n = Math.round(n)
  if (spec.min !== null) n = Math.max(spec.min, n)
  if (spec.max !== null) n = Math.min(spec.max, n)
  return n
}

/** The value shown for a parameter: the user's override, else the script's default. */
export function effectiveValue(spec: ParamSpecInfo, overrides: ParamMap): ParamValue {
  return spec.name in overrides ? overrides[spec.name] : spec.default
}

export function isOverridden(spec: ParamSpecInfo, overrides: ParamMap): boolean {
  return spec.name in overrides && overrides[spec.name] !== spec.default
}

/** Text for a number in an input (no float noise like 0.30000000000000004). */
export function formatNumber(n: number): string {
  return String(Number(n.toPrecision(12)))
}
