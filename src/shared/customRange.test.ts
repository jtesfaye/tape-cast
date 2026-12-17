import { describe, expect, it } from 'vitest'
import { DEFAULT_MAX_BARS } from './types'
import {
  CUSTOM_RANGE_HINT,
  CUSTOM_RANGE_TZ,
  addDays,
  customRangeEpoch,
  customRangeRunLabel,
  datasetTradeDates,
  formatBacktestDataLine,
  isIsoDate,
  resolveLoadWindow,
  sessionBounds,
  suggestCustomRange,
  tradeDate,
  truncationNotice,
  validateCustomRange
} from './customRange'

/** 2024-01-08 00:00 UTC, the 1D bar label for the Monday CME trade date. */
const MONDAY_DAILY = Date.parse('2024-01-08T00:00:00Z') / 1000
/** Sunday 17:00 CST = Monday session open. */
const MONDAY_OPEN = Date.parse('2024-01-07T23:00:00Z') / 1000
/** Monday 16:00 CST = Monday session close. */
const MONDAY_CLOSE = Date.parse('2024-01-08T22:00:00Z') / 1000
const JULY_OPEN = Date.parse('2024-07-07T22:00:00Z') / 1000
const JULY_CLOSE = Date.parse('2024-07-08T21:00:00Z') / 1000

const WIDE = { first_time: MONDAY_OPEN, last_time: Date.parse('2024-07-08T21:00:00Z') / 1000 }

describe('CME session dates in America/Chicago', () => {
  it('names the zone the picker uses', () => {
    expect(CUSTOM_RANGE_TZ).toBe('America/Chicago')
    expect(CUSTOM_RANGE_HINT).toContain('America/Chicago')
  })

  it('maps session open, the 16:00 close, and the next open onto trade dates', () => {
    expect(tradeDate(MONDAY_OPEN)).toBe('2024-01-08')
    expect(tradeDate(MONDAY_OPEN - 1)).toBe('2024-01-07')
    expect(tradeDate(MONDAY_CLOSE)).toBe('2024-01-08')
    expect(tradeDate(Date.parse('2024-01-08T23:00:00Z') / 1000)).toBe('2024-01-09')
    expect(tradeDate(JULY_OPEN)).toBe('2024-07-08')
    expect(tradeDate(JULY_CLOSE)).toBe('2024-07-08')
  })

  it('winter and summer session bounds match Chicago wall time, including a DST-change day', () => {
    expect(sessionBounds('2024-01-08')).toEqual({ start: MONDAY_OPEN, end: MONDAY_CLOSE })
    expect(sessionBounds('2024-07-08')).toEqual({ start: JULY_OPEN, end: JULY_CLOSE })
    // 2024-03-10 springs forward at 02:00 Chicago. 17:00 the evening before is still CST; 16:00 that day is CDT.
    expect(sessionBounds('2024-03-10')).toEqual({
      start: Date.parse('2024-03-09T23:00:00Z') / 1000,
      end: Date.parse('2024-03-10T21:00:00Z') / 1000
    })
    // 2024-11-03 falls back at 02:00. 17:00 the evening before is still CDT; 16:00 that day is CST.
    expect(sessionBounds('2024-11-03')).toEqual({
      start: Date.parse('2024-11-02T22:00:00Z') / 1000,
      end: Date.parse('2024-11-03T22:00:00Z') / 1000
    })
  })

  it('a one-day range contains that trade date’s 1D bar and not the neighbours', () => {
    const bounds = customRangeEpoch({ start: '2024-01-08', end: '2024-01-08' })
    expect(MONDAY_DAILY).toBeGreaterThanOrEqual(bounds.start)
    expect(MONDAY_DAILY).toBeLessThanOrEqual(bounds.end)
    expect(Date.parse('2024-01-07T00:00:00Z') / 1000).toBeLessThan(bounds.start)
    expect(Date.parse('2024-01-09T00:00:00Z') / 1000).toBeGreaterThan(bounds.end)
    const summer = customRangeEpoch({ start: '2024-07-08', end: '2024-07-08' })
    const julyDaily = Date.parse('2024-07-08T00:00:00Z') / 1000
    expect(julyDaily).toBeGreaterThanOrEqual(summer.start)
    expect(julyDaily).toBeLessThanOrEqual(summer.end)
  })

  it('a multi-day range runs from the first session open through the last session close', () => {
    expect(customRangeEpoch({ start: '2024-01-08', end: '2024-01-10' })).toEqual({
      start: MONDAY_OPEN,
      end: Date.parse('2024-01-10T22:00:00Z') / 1000
    })
  })
})

describe('validateCustomRange', () => {
  it('rejects empty, impossible, and reversed dates', () => {
    expect(validateCustomRange({ start: '', end: '' }, WIDE)).toBe('Choose a start date and an end date.')
    expect(validateCustomRange({ start: '2024-01-08', end: '' }, WIDE)).toBe('Choose a start date and an end date.')
    expect(validateCustomRange(null, WIDE)).toBe('Choose a start date and an end date.')
    expect(validateCustomRange({ start: '2024-02-31', end: '2024-03-01' }, WIDE)).toBe('Use real calendar dates.')
    expect(validateCustomRange({ start: '2023-02-29', end: '2023-03-01' }, WIDE)).toBe('Use real calendar dates.')
    expect(isIsoDate('2024-02-29')).toBe(true)
    expect(validateCustomRange({ start: '2024-01-10', end: '2024-01-08' }, WIDE)).toBe(
      'End date must be on or after the start date.'
    )
  })

  it('rejects dates outside the dataset and accepts the inclusive edges', () => {
    const bounds = datasetTradeDates(WIDE)
    expect(bounds).toEqual({ min: '2024-01-08', max: '2024-07-08' })
    expect(validateCustomRange({ start: '2024-01-08', end: '2024-07-08' }, WIDE)).toBeNull()
    expect(validateCustomRange({ start: '2024-01-07', end: '2024-01-08' }, WIDE)).toBe(
      'Dates must be between 2024-01-08 and 2024-07-08 (America/Chicago, the bars on disk).'
    )
    expect(validateCustomRange({ start: '2024-07-08', end: '2024-07-09' }, WIDE)).toMatch(/between/)
    expect(validateCustomRange({ start: '2024-01-08', end: '2024-01-08' }, { first_time: null, last_time: null })).toBe(
      'This dataset has no bars, so a custom range cannot be applied.'
    )
  })
})

describe('resolveLoadWindow', () => {
  const last = 1_800_000_000
  const info = { first_time: 1_600_000_000, last_time: last }

  it('presets: all is epoch 0, auto omits start, 30d/1y are relative to the last bar', () => {
    expect(resolveLoadWindow('all', null, info)).toEqual({ start: 0 })
    expect(resolveLoadWindow('auto', null, info)).toEqual({})
    expect(resolveLoadWindow('30d', null, info)).toEqual({ start: last - 30 * 86400 })
    expect(resolveLoadWindow('1y', null, info)).toEqual({ start: last - 365 * 86400 })
  })

  it('custom passes both session epochs, or an error and no window', () => {
    expect(resolveLoadWindow('custom', { start: '2024-01-08', end: '2024-01-10' }, WIDE)).toEqual({
      start: MONDAY_OPEN,
      end: Date.parse('2024-01-10T22:00:00Z') / 1000
    })
    const bad = resolveLoadWindow('custom', { start: '2024-01-10', end: '2024-01-08' }, WIDE)
    expect(bad.error).toMatch(/on or after/)
    expect(bad.start).toBeUndefined()
  })
})

describe('suggest, truncation, and the results line', () => {
  it('suggests the loaded bars’ trade dates, else the dataset', () => {
    expect(suggestCustomRange({ first_time: MONDAY_OPEN, last_time: MONDAY_CLOSE }, null)).toEqual({
      start: '2024-01-08',
      end: '2024-01-08'
    })
    expect(suggestCustomRange(null, WIDE)).toEqual({ start: '2024-01-08', end: '2024-07-08' })
    expect(suggestCustomRange({ first_time: null, last_time: null }, null)).toBeNull()
  })

  it('tells the user when the bar cap cuts the start date', () => {
    expect(truncationNotice('2024-01-08')).toBe(
      `This range is longer than ${DEFAULT_MAX_BARS.toLocaleString()} bars, so the chart kept the most recent ones and starts later than 2024-01-08.`
    )
  })

  it('the run-info line shows the chosen Chicago dates, and the cap when the window was cut', () => {
    expect(
      formatBacktestDataLine({
        timeframe: '5m',
        custom: { start: '2024-01-08', end: '2024-01-10', truncated: false },
        startText: 'Jan 7, 2024, 06:00 PM',
        endText: 'Jan 10, 2024, 03:59 PM',
        bars: 1200
      })
    ).toBe('5m · 2024-01-08 → 2024-01-10 CT · Jan 7, 2024, 06:00 PM → Jan 10, 2024, 03:59 PM · 1,200 bars')
    expect(customRangeRunLabel({ start: '2024-01-08', end: '2024-06-01', truncated: true })).toBe(
      `2024-01-08 → 2024-06-01 CT, capped at ${DEFAULT_MAX_BARS.toLocaleString()} bars`
    )
    expect(
      formatBacktestDataLine({
        timeframe: '1h',
        custom: null,
        startText: 'a',
        endText: 'b',
        bars: 3
      })
    ).toBe('1h · a → b · 3 bars')
  })
})

describe('addDays', () => {
  it('crosses month ends', () => {
    expect(addDays('2024-01-31', 1)).toBe('2024-02-01')
    expect(addDays('2024-03-01', -1)).toBe('2024-02-29')
  })
})
