import type { OHLCV } from '@shared/types'

export const VISIBLE_BARS = 200

export interface LogicalRange {
  from: number
  to: number
}

/** Index of the last bar with time <= t (0 if t precedes all bars). */
export function lastIndexAtOrBefore(bars: readonly OHLCV[], t: number): number {
  let lo = 0
  let hi = bars.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (bars[mid].time <= t) lo = mid
    else hi = mid - 1
  }
  return Math.max(lo, 0)
}

/** Time of the bar at the center of the visible logical range (null if unknown). */
export function centerTimeOf(bars: readonly OHLCV[], range: LogicalRange | null): number | null {
  if (!range || bars.length === 0) return null
  const idx = Math.min(Math.max(Math.round((range.from + range.to) / 2), 0), bars.length - 1)
  return bars[idx].time
}

/**
 * Where to put the viewport after swapping in `bars` (timeframe/range change):
 * centered on `centerTime` when it falls inside the new data, otherwise the most
 * recent ~VISIBLE_BARS bars.
 */
export function nextVisibleRange(
  bars: readonly OHLCV[],
  centerTime: number | null,
  visible: number = VISIBLE_BARS
): LogicalRange {
  const n = bars.length
  if (centerTime !== null && n > 0 && centerTime >= bars[0].time && centerTime <= bars[n - 1].time) {
    const i = lastIndexAtOrBefore(bars, centerTime)
    return { from: i - visible / 2, to: i + visible / 2 }
  }
  return { from: n - visible, to: n + 5 }
}
