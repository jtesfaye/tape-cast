import { describe, expect, it } from 'vitest'
import { BarIndex, tradeDateEpoch } from './barIndex'

const utc = (s: string): number => Date.parse(s + 'Z') / 1000
const bars = (start: string, stepS: number, n: number): number[] =>
  Array.from({ length: n }, (_, i) => utc(start) + i * stepS)

describe('BarIndex (intraday)', () => {
  const t5 = bars('2024-03-12T14:00:00', 300, 12) // 14:00 .. 14:55
  const idx = new BarIndex(t5, '5m')

  it('on-bar times: start = left edge (k - 0.5), end = right edge (k + 0.5)', () => {
    expect(idx.position(t5[3], 'start')).toBe(2.5)
    expect(idx.position(t5[3], 'end')).toBe(3.5)
    expect(idx.snap(t5[3])).toBe(t5[3])
  })

  it('a time inside a bar belongs to that bar', () => {
    const inside = t5[4] + 123
    expect(idx.containing(inside)).toBe(4)
    expect(idx.snap(inside)).toBe(t5[4])
    expect(idx.position(inside, 'start')).toBe(3.5)
  })

  it('times off the loaded range extrapolate with the nominal bar length (usable off-screen)', () => {
    expect(idx.position(t5[0] - 300 * 10, 'start')).toBe(-10.5)
    expect(idx.position(t5[11] + 300 * 5, 'end')).toBe(11 + 5 + 0.5)
    expect(idx.snap(t5[0] - 1)).toBeNull()
    expect(idx.snap(t5[11] + 299)).toBe(t5[11]) // still inside the last bar
    expect(idx.snap(t5[11] + 300)).toBeNull() // after the last bar
  })

  it('works on a coarser chart: 5m overlay times land in the containing 1h bar', () => {
    const h = new BarIndex(bars('2024-03-12T13:00:00', 3600, 5), '1h')
    const t = utc('2024-03-12T15:35:00')
    expect(h.containing(t)).toBe(2)
    expect(h.snap(t)).toBe(utc('2024-03-12T15:00:00'))
    // a zone 15:35 -> 16:20 covers the 15:00 and 16:00 bars completely
    expect(h.position(t, 'start')).toBe(1.5)
    expect(h.position(utc('2024-03-12T16:20:00'), 'end')).toBe(3.5)
  })

  it('works on a finer chart: 1h overlay times map to bar boundaries', () => {
    const m = new BarIndex(bars('2024-03-12T14:00:00', 60, 120), '1m')
    expect(m.snap(utc('2024-03-12T14:30:00'))).toBe(utc('2024-03-12T14:30:00'))
    expect(m.position(utc('2024-03-12T15:00:00'), 'start')).toBe(59.5)
  })

  it('empty bars are harmless', () => {
    const e = new BarIndex([], '5m')
    expect(e.snap(1)).toBeNull()
    expect(e.position(1, 'start')).toBe(-0.5)
  })

  it('a weekend gap maps to the last bar before the gap', () => {
    const t = [utc('2024-03-08T21:00:00'), utc('2024-03-10T22:00:00')]
    const g = new BarIndex(t, '1h')
    expect(g.containing(utc('2024-03-09T12:00:00'))).toBe(0)
  })
})

describe('BarIndex (1D = CME trade dates)', () => {
  it('tradeDateEpoch: session starts 18:00 ET (winter and summer)', () => {
    // EST (UTC-5): Sunday 18:00 ET = 23:00Z belongs to Monday's trade date
    expect(tradeDateEpoch(utc('2024-01-07T23:00:00'))).toBe(utc('2024-01-08T00:00:00'))
    expect(tradeDateEpoch(utc('2024-01-08T22:59:00'))).toBe(utc('2024-01-08T00:00:00'))
    // EDT (UTC-4): 22:00Z = 18:00 ET -> next trade date, 21:59Z -> still today
    expect(tradeDateEpoch(utc('2024-03-12T21:59:00'))).toBe(utc('2024-03-12T00:00:00'))
    expect(tradeDateEpoch(utc('2024-03-12T22:00:00'))).toBe(utc('2024-03-13T00:00:00'))
    expect(tradeDateEpoch(utc('2024-03-12T14:30:00'))).toBe(utc('2024-03-12T00:00:00'))
  })

  it('maps real instants to the daily bar labelled with their trade date', () => {
    const daily = new BarIndex(
      [utc('2024-03-11T00:00:00'), utc('2024-03-12T00:00:00'), utc('2024-03-13T00:00:00')], '1D'
    )
    expect(daily.snap(utc('2024-03-12T14:30:00'))).toBe(utc('2024-03-12T00:00:00'))
    expect(daily.snap(utc('2024-03-12T22:30:00'))).toBe(utc('2024-03-13T00:00:00')) // evening session = next day
    expect(daily.position(utc('2024-03-12T14:30:00'), 'start')).toBe(0.5)
    expect(daily.snap(utc('2024-03-14T14:30:00'))).toBeNull()
  })
})
