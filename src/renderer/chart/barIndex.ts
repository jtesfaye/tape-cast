import type { Timeframe } from '@shared/types'
import { DISPLAY_TZ } from '../lib/format'

/** Nominal bar length in seconds (used to extrapolate beyond the loaded bars). */
export const TF_SECONDS: Record<Timeframe, number> = {
  '15s': 15,
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '1h': 3600,
  '4h': 14400,
  '1D': 86400
}

const etFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: DISPLAY_TZ,
  hourCycle: 'h23',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  second: 'numeric'
})

/**
 * CME trade date of an instant, as the daily bar label (trade date at 00:00 UTC, epoch seconds):
 * the session starts 18:00 America/New_York, so ET wall time + 6 h, floored to the day.
 * Mirrors python/workshop/data/resample.py (1D).
 */
export function tradeDateEpoch(t: number): number {
  const p: Record<string, number> = {}
  for (const part of etFormat.formatToParts(new Date(t * 1000))) {
    if (part.type !== 'literal') p[part.type] = Number(part.value)
  }
  const wall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) / 1000
  const shifted = wall + 6 * 3600
  return shifted - (shifted % 86400)
}

/**
 * Maps real instants (epoch seconds, as scripts emit them) onto the bars currently on the chart.
 *
 * Bar k is drawn centred on logical index k, so it covers logical [k - 0.5, k + 0.5]. An overlay start
 * time maps to the LEFT edge of the bar that contains it, an end time to the RIGHT edge of its bar — this
 * keeps a zone that spans bars [a..b] covering those bars completely, on any timeframe. Times outside the
 * loaded range extrapolate with the nominal bar length (logicalToCoordinate works off-screen too).
 *
 * 1D bars are labelled with the CME trade date, so instants are converted with `tradeDateEpoch` first.
 */
export class BarIndex {
  readonly step: number

  constructor(
    readonly times: readonly number[],
    readonly timeframe: Timeframe
  ) {
    this.step = TF_SECONDS[timeframe]
  }

  get length(): number {
    return this.times.length
  }

  normalize(t: number): number {
    return this.timeframe === '1D' ? tradeDateEpoch(t) : t
  }

  /** index of the last bar with time <= tn, or -1 */
  private floorIndex(tn: number): number {
    const a = this.times
    let lo = 0
    let hi = a.length - 1
    if (hi < 0 || tn < a[0]) return -1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (a[mid] <= tn) lo = mid
      else hi = mid - 1
    }
    return lo
  }

  /** Index of the bar containing `t` (virtual index <0 or >=n outside the loaded bars). */
  containing(t: number): number {
    const n = this.times.length
    if (n === 0) return 0
    const tn = this.normalize(t)
    const i = this.floorIndex(tn)
    if (i < 0) return Math.floor((tn - this.times[0]) / this.step)
    if (i === n - 1) return n - 1 + Math.floor((tn - this.times[n - 1]) / this.step)
    return i
  }

  /** Logical position of the left (`start`) or right (`end`) edge of the bar containing `t`. */
  position(t: number, edge: 'start' | 'end'): number {
    const j = this.containing(t)
    return edge === 'start' ? j - 0.5 : j + 0.5
  }

  /** Time of the loaded bar that contains `t`, or null if `t` is outside the loaded bars. */
  snap(t: number): number | null {
    const n = this.times.length
    if (n === 0) return null
    const j = this.containing(t)
    return j >= 0 && j < n ? this.times[j] : null
  }
}
