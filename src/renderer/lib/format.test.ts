import { describe, expect, it } from 'vitest'
import { TickMarkType } from 'lightweight-charts'
import { crosshairFormatter, derivePriceFormat, formatStamp, tickFormatter } from './format'

const utc = (s: string): number => Date.parse(s + 'Z') / 1000
const tick = (tf: Parameters<typeof tickFormatter>[0], iso: string) =>
  tickFormatter(tf)(utc(iso) as never, TickMarkType.Time)

describe('ET time formatting (data stays UTC)', () => {
  it('spring forward 2024-03-10: 01:59 EST -> 03:00 EDT', () => {
    expect(tick('1m', '2024-03-10T06:59:00')).toBe('01:59') // EST (UTC-5)
    expect(tick('1m', '2024-03-10T07:00:00')).toBe('03:00') // EDT (UTC-4), 02:xx skipped
  })

  it('fall back 2024-11-03: 01:59 EDT -> 01:00 EST', () => {
    expect(tick('1m', '2024-11-03T05:59:00')).toBe('01:59') // EDT
    expect(tick('1m', '2024-11-03T06:00:00')).toBe('01:00') // EST again
    expect(tick('1m', '2024-11-03T07:00:00')).toBe('02:00')
  })

  it('regular offsets: winter UTC-5, summer UTC-4', () => {
    expect(tick('5m', '2024-01-15T14:30:00')).toBe('09:30')
    expect(tick('5m', '2024-07-15T13:30:00')).toBe('09:30')
  })

  it('tick types: year / month / day', () => {
    const t = utc('2024-03-10T12:00:00') as never
    const f = tickFormatter('1h')
    expect(f(t, TickMarkType.Year)).toBe('2024')
    expect(f(t, TickMarkType.Month)).toBe('Mar')
    expect(f(t, TickMarkType.DayOfMonth)).toBe('Mar 10')
  })

  it('crosshair label carries the date and an ET suffix', () => {
    const s = crosshairFormatter('1m')(utc('2024-03-10T07:00:00') as never)
    expect(s).toContain('Mar 10, 2024')
    expect(s).toMatch(/03:00 ET$/)
  })

  it('1D bars are CME trade dates at 00:00 UTC and render in UTC (not the previous ET day)', () => {
    const t = utc('2024-03-10T00:00:00')
    expect(crosshairFormatter('1D')(t as never)).toBe('Sun, Mar 10, 2024')
    expect(formatStamp(t, '1D')).toBe('Mar 10, 2024')
    // the same instant as an intraday bar is still Mar 9 in ET
    expect(formatStamp(t, '1h')).toContain('Mar 9, 2024')
  })

  it('formatStamp handles null', () => {
    expect(formatStamp(null, '1m')).toBe('—')
  })
})

describe('derivePriceFormat', () => {
  it('derives precision from decimals', () => {
    expect(derivePriceFormat([100, 101.5, 102.25])).toEqual({ precision: 2, minMove: 0.01 })
    expect(derivePriceFormat([100, 101])).toEqual({ precision: 0, minMove: 1 })
    expect(derivePriceFormat([1.12345, 1.1])).toEqual({ precision: 5, minMove: 0.00001 })
  })
})
