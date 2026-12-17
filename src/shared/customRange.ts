import { DEFAULT_MAX_BARS, type CustomRange, type RangePreset } from './types'

/** NQ dates in the custom picker are CME trade dates in this zone, not UTC. */
export const CUSTOM_RANGE_TZ = 'America/Chicago'

/**
 * Shown on the Custom control and in the picker.
 * Dates are not UTC midnights: each one is the Globex session that settles that Chicago date.
 */
export const CUSTOM_RANGE_HINT =
  'Dates are CME trade dates in America/Chicago. Each date is the NQ session from 5:00 p.m. Central the evening before through 4:00 p.m. Central that day.'

/** Session open on the calendar day before the trade date (5:00 p.m. Chicago). */
const SESSION_OPEN_HOUR = 17
/** Inclusive session close on the trade date (4:00 p.m. Chicago). */
const SESSION_CLOSE_HOUR = 16

const PRESET_DAYS: Record<'30d' | '90d' | '1y', number> = {
  '30d': 30,
  '90d': 90,
  '1y': 365
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/

export interface AppliedCustomRange {
  start: string
  end: string
  truncated: boolean
}

export interface LoadWindow {
  start?: number
  end?: number
  /** Set when a custom range cannot be loaded. */
  error?: string
}

interface WallClock {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

let formatter: Intl.DateTimeFormat | null = null

function chicagoFormatter(): Intl.DateTimeFormat {
  return (formatter ??= new Intl.DateTimeFormat('en-US', {
    timeZone: CUSTOM_RANGE_TZ,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  }))
}

function wallFromEpochMs(utcMs: number): WallClock {
  const parts = chicagoFormatter().formatToParts(new Date(utcMs))
  const num = (type: Intl.DateTimeFormatPartTypes): number => Number(parts.find((p) => p.type === type)?.value)
  return {
    year: num('year'),
    month: num('month'),
    day: num('day'),
    hour: num('hour'),
    minute: num('minute'),
    second: num('second')
  }
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

function ymd(year: number, month: number, day: number): string {
  return `${year}-${pad(month)}-${pad(day)}`
}

export function addDays(date: string, days: number): string {
  const [year, month, day] = date.split('-').map(Number)
  const next = new Date(Date.UTC(year, month - 1, day + days))
  return ymd(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate())
}

/** True for a real `YYYY-MM-DD` calendar date (rejects 2024-02-31 and unpadded forms). */
export function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const m = DATE_RE.exec(value)
  if (!m) return false
  const year = Number(m[1])
  const month = Number(m[2])
  const day = Number(m[3])
  const dt = new Date(Date.UTC(year, month - 1, day))
  return dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day
}

/**
 * CME trade date of an instant. At or after 17:00 Chicago the bar belongs to the next
 * calendar day's session; 16:00 Chicago still belongs to that calendar day.
 */
export function tradeDate(epochSec: number): string {
  const wall = wallFromEpochMs(epochSec * 1000)
  let date = ymd(wall.year, wall.month, wall.day)
  let hour = wall.hour
  // Some ICU builds format midnight as 24:00 on the previous calendar day.
  if (hour === 24) {
    hour = 0
    date = addDays(date, 1)
  }
  return hour >= SESSION_OPEN_HOUR ? addDays(date, 1) : date
}

/** Epoch seconds of a Chicago wall-clock time on `YYYY-MM-DD`. */
export function chicagoWallToEpoch(date: string, hour: number, minute = 0, second = 0): number {
  const [year, month, day] = date.split('-').map(Number)
  const guess = Date.UTC(year, month - 1, day, hour, minute, second)
  const offsetAt = (utcMs: number): number => {
    const wall = wallFromEpochMs(utcMs)
    return Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second) - utcMs
  }
  let utc = guess - offsetAt(guess)
  const corrected = guess - offsetAt(utc)
  if (corrected !== utc) utc = corrected
  return Math.floor(utc / 1000)
}

/** Inclusive epoch bounds of the single CME session that settles on `date`. */
export function sessionBounds(date: string): { start: number; end: number } {
  return {
    start: chicagoWallToEpoch(addDays(date, -1), SESSION_OPEN_HOUR),
    end: chicagoWallToEpoch(date, SESSION_CLOSE_HOUR)
  }
}

/** Inclusive epoch bounds from the start date's session open through the end date's session close. */
export function customRangeEpoch(range: CustomRange): { start: number; end: number } {
  return {
    start: sessionBounds(range.start).start,
    end: sessionBounds(range.end).end
  }
}

export function datasetTradeDates(
  info: { first_time: number | null; last_time: number | null } | null
): { min: string; max: string } | null {
  if (!info || info.first_time == null || info.last_time == null) return null
  const min = tradeDate(info.first_time)
  const max = tradeDate(info.last_time)
  return max < min ? { min: max, max: min } : { min, max }
}

/** Empty, impossible, or reversed dates. Does not look at the dataset. */
export function customRangeSyntaxError(range: { start: string; end: string } | null | undefined): string | null {
  const start = range?.start.trim() ?? ''
  const end = range?.end.trim() ?? ''
  if (!start || !end) return 'Choose a start date and an end date.'
  if (!isIsoDate(start) || !isIsoDate(end)) return 'Use real calendar dates.'
  if (end < start) return 'End date must be on or after the start date.'
  return null
}

/** Dataset coverage, after the dates themselves are valid. */
export function customRangeBoundsError(
  range: CustomRange,
  info: { first_time: number | null; last_time: number | null } | null
): string | null {
  const bounds = datasetTradeDates(info)
  if (!bounds) return 'This dataset has no bars, so a custom range cannot be applied.'
  if (range.start < bounds.min || range.end > bounds.max) {
    return `Dates must be between ${bounds.min} and ${bounds.max} (America/Chicago, the bars on disk).`
  }
  return null
}

export function validateCustomRange(
  range: { start: string; end: string } | null | undefined,
  info: { first_time: number | null; last_time: number | null } | null
): string | null {
  const syntax = customRangeSyntaxError(range)
  if (syntax) return syntax
  return customRangeBoundsError({ start: range!.start.trim(), end: range!.end.trim() }, info)
}

/**
 * Epoch window passed to the loader. `start` is omitted for Auto (the loader picks the
 * default). `end` is set only for a custom range. `0` means the full history.
 */
export function resolveLoadWindow(
  preset: RangePreset,
  customRange: CustomRange | null,
  info: { first_time: number | null; last_time: number | null }
): LoadWindow {
  if (preset === 'all') return { start: 0 }
  if (preset === 'auto') return {}
  if (preset === 'custom') {
    const error = validateCustomRange(customRange, info)
    if (error || !customRange) return { error: error ?? 'Choose a start date and an end date.' }
    return customRangeEpoch({ start: customRange.start.trim(), end: customRange.end.trim() })
  }
  if (info.last_time == null) return {}
  return { start: info.last_time - PRESET_DAYS[preset] * 86400 }
}

/** Draft dates when the user opens Custom before ever applying one: the loaded bars, else the dataset. */
export function suggestCustomRange(
  meta: { first_time: number | null; last_time: number | null } | null,
  info: { first_time: number | null; last_time: number | null } | null
): CustomRange | null {
  const source = meta?.first_time != null && meta.last_time != null ? meta : info
  if (!source || source.first_time == null || source.last_time == null) return null
  const start = tradeDate(source.first_time)
  const end = tradeDate(source.last_time)
  return end < start ? { start: end, end: start } : { start, end }
}

export function truncationNotice(startDate: string): string {
  const cap = DEFAULT_MAX_BARS.toLocaleString()
  return `This range is longer than ${cap} bars, so the chart kept the most recent ones and starts later than ${startDate}.`
}

/** Date fragment for the Results run-info row. Null when the run was not a custom range. */
export function customRangeRunLabel(range: AppliedCustomRange | null): string | null {
  if (!range) return null
  const cap = range.truncated ? `, capped at ${DEFAULT_MAX_BARS.toLocaleString()} bars` : ''
  return `${range.start} → ${range.end} CT${cap}`
}

export function formatBacktestDataLine(input: {
  timeframe: string
  custom: AppliedCustomRange | null
  startText: string
  endText: string
  bars: number
}): string {
  const bits = [input.timeframe]
  const label = customRangeRunLabel(input.custom)
  if (label) bits.push(label)
  bits.push(`${input.startText} → ${input.endText}`)
  bits.push(`${input.bars.toLocaleString()} bars`)
  return bits.join(' · ')
}
