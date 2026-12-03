import { TickMarkType, type Time } from 'lightweight-charts'
import type { Timeframe } from '@shared/types'

export const DISPLAY_TZ = 'America/New_York'

const cache = new Map<string, Intl.DateTimeFormat>()
function dtf(timeZone: string, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = timeZone + JSON.stringify(opts)
  let f = cache.get(key)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', ...opts })
    cache.set(key, f)
  }
  return f
}

/**
 * Daily bars are labeled with the CME trade date at 00:00 UTC (see python/README.md),
 * so they must be rendered in UTC; intraday bars are real instants shown in ET.
 */
function zoneFor(tf: Timeframe): string {
  return tf === '1D' ? 'UTC' : DISPLAY_TZ
}

const toMs = (t: Time): number => (typeof t === 'number' ? t * 1000 : 0)

export function tickFormatter(tf: Timeframe) {
  const tz = zoneFor(tf)
  return (time: Time, type: TickMarkType): string => {
    const d = new Date(toMs(time))
    switch (type) {
      case TickMarkType.Year:
        return dtf(tz, { year: 'numeric' }).format(d)
      case TickMarkType.Month:
        return dtf(tz, { month: 'short' }).format(d)
      case TickMarkType.DayOfMonth:
        return dtf(tz, { day: 'numeric', month: 'short' }).format(d)
      case TickMarkType.TimeWithSeconds:
        return dtf(tz, { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(d)
      default:
        return dtf(tz, { hour: '2-digit', minute: '2-digit' }).format(d)
    }
  }
}

export function crosshairFormatter(tf: Timeframe) {
  const tz = zoneFor(tf)
  return (time: Time): string => {
    const d = new Date(toMs(time))
    if (tf === '1D') {
      return dtf(tz, { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' }).format(d)
    }
    return (
      dtf(tz, {
        weekday: 'short',
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      }).format(d) + ' ET'
    )
  }
}

/** Compact "Mar 12 2024 14:35" in ET (or trade date for 1D). */
export function formatStamp(sec: number | null, tf: Timeframe): string {
  if (sec === null) return '—'
  const d = new Date(sec * 1000)
  if (tf === '1D') return dtf('UTC', { year: 'numeric', month: 'short', day: 'numeric' }).format(d)
  return dtf(DISPLAY_TZ, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  }).format(d)
}

export function formatDate(sec: number | null): string {
  if (sec === null) return '—'
  return dtf('UTC', { year: 'numeric', month: 'short', day: 'numeric' }).format(new Date(sec * 1000))
}

/** Price precision/minMove for generic files: derive from decimals in a sample. */
export function derivePriceFormat(prices: number[]): { precision: number; minMove: number } {
  let maxDec = 0
  const step = Math.max(1, Math.floor(prices.length / 500))
  for (let i = 0; i < prices.length; i += step) {
    const s = prices[i].toFixed(6).replace(/0+$/, '')
    const dec = s.includes('.') ? s.length - s.indexOf('.') - 1 : 0
    if (dec > maxDec) maxDec = dec
  }
  const precision = Math.min(Math.max(maxDec, 0), 6)
  return { precision, minMove: Number(`1e-${precision}`) } // exact (Math.pow(10,-5) is 0.00000999…)
}

export function datasetLabel(path: string, defaultPath: string, defaultLabel: string): string {
  if (path === defaultPath) return defaultLabel
  const parts = path.split('/').filter(Boolean)
  return parts[parts.length - 1] ?? path
}
