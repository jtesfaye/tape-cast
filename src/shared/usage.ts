/** Format a rate-limit reset for the banner and the sidebar meter. */

export interface ResetParts {
  /** Clock time in the given zone, e.g. "12:50 PM". */
  clock: string
  zoneName: string
  /** "2 h 4 m", "45 s", or "now". */
  countdown: string
  /** True when `nowMs` is still before the reset. */
  pending: boolean
}

export function formatReset(resetsAtSec: number, nowMs: number, timeZone = 'America/Chicago'): ResetParts {
  const when = new Date(resetsAtSec * 1000)
  const clock = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true
  }).format(when)
  const zoneName =
    new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'short' })
      .formatToParts(when)
      .find((p) => p.type === 'timeZoneName')?.value ?? timeZone
  const remain = Math.max(0, Math.round(resetsAtSec * 1000 - nowMs) / 1000)
  return { clock, zoneName, countdown: formatCountdown(remain), pending: remain > 0 }
}

export function formatCountdown(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec))
  if (s <= 0) return 'now'
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  if (h > 0) return m > 0 ? `${h} h ${m} m` : `${h} h`
  if (m > 0) return `${m} m`
  return `${sec} s`
}

export function usageBanner(message: string, resetsAtSec: number | undefined, nowMs: number, timeZone = 'America/Chicago'): string {
  if (resetsAtSec == null) return message
  const r = formatReset(resetsAtSec, nowMs, timeZone)
  return `Claude usage limit reached. Resets ${r.clock} ${r.zoneName} (in ${r.countdown}).`
}

/** Utilization is stored as 0..1. Values above 1 are treated as percents. */
export function normalizeUtilization(value: number | undefined): number | undefined {
  if (value == null || !Number.isFinite(value) || value < 0) return undefined
  return value > 1 ? Math.min(1, value / 100) : value
}

export function usageAmber(utilization: number | undefined): boolean {
  return utilization != null && utilization >= 0.8
}
