/**
 * Logical position -> x coordinate (CSS px, pane-relative), for FRACTIONAL positions.
 *
 * lightweight-charts' `timeScale().logicalToCoordinate()` returns 0 for any non-integer index (it is meant for
 * bar indices), but overlay edges sit on bar edges (k +- 0.5) and may be far off-screen. So interpolate between
 * the coordinates of the two surrounding integer indices (linear, bars are equally spaced).
 */
export interface LogicalToX {
  logicalToCoordinate(logical: number): number | null
}

export function logicalToX(ts: LogicalToX, pos: number): number | null {
  const i = Math.floor(pos)
  const a = ts.logicalToCoordinate(i)
  if (a === null) return null
  const frac = pos - i
  if (frac === 0) return a
  const b = ts.logicalToCoordinate(i + 1)
  return b === null ? null : a + frac * (b - a)
}
