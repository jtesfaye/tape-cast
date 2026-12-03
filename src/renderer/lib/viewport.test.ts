import { describe, expect, it } from 'vitest'
import type { OHLCV } from '@shared/types'
import { centerTimeOf, lastIndexAtOrBefore, nextVisibleRange } from './viewport'

const mk = (times: number[]): OHLCV[] =>
  times.map((time) => ({ time, open: 1, high: 2, low: 0.5, close: 1.5, volume: 1 }))
const range = (start: number, step: number, n: number): OHLCV[] =>
  mk(Array.from({ length: n }, (_, i) => start + i * step))

describe('viewport helpers', () => {
  it('lastIndexAtOrBefore', () => {
    const bars = mk([10, 20, 30])
    expect(lastIndexAtOrBefore(bars, 5)).toBe(0)
    expect(lastIndexAtOrBefore(bars, 20)).toBe(1)
    expect(lastIndexAtOrBefore(bars, 29)).toBe(1)
    expect(lastIndexAtOrBefore(bars, 99)).toBe(2)
    expect(lastIndexAtOrBefore([], 1)).toBe(0)
  })

  it('centerTimeOf maps the logical center to a bar time and clamps', () => {
    const bars = mk([10, 20, 30, 40, 50])
    expect(centerTimeOf(bars, { from: 1, to: 3 })).toBe(30)
    expect(centerTimeOf(bars, { from: -50, to: -10 })).toBe(10)
    expect(centerTimeOf(bars, { from: 40, to: 80 })).toBe(50)
    expect(centerTimeOf(bars, null)).toBeNull()
    expect(centerTimeOf([], { from: 0, to: 1 })).toBeNull()
  })

  it('keeps the same center time when switching 5m -> 1h', () => {
    const fiveMin = range(0, 300, 10_000)
    const hourly = range(0, 3600, 834)
    const center = centerTimeOf(fiveMin, { from: 4000, to: 4200 }) // bar 4100
    expect(center).toBe(4100 * 300)
    const r = nextVisibleRange(hourly, center)
    const mid = Math.round((r.from + r.to) / 2)
    expect(Math.abs(hourly[mid].time - center!)).toBeLessThanOrEqual(3600)
    expect(r.to - r.from).toBe(200)
  })

  it('falls back to the most recent ~200 bars when the center is outside the new data', () => {
    const bars = range(1_000_000, 60, 1000)
    expect(nextVisibleRange(bars, 5)).toEqual({ from: 800, to: 1005 })
    expect(nextVisibleRange(bars, bars[999].time + 1)).toEqual({ from: 800, to: 1005 })
    expect(nextVisibleRange(bars, null)).toEqual({ from: 800, to: 1005 })
  })

  it('centers on the nearest earlier bar when the exact time is missing', () => {
    const bars = mk([0, 100, 200, 300, 400])
    const r = nextVisibleRange(bars, 250, 4)
    expect(r).toEqual({ from: 0, to: 4 }) // index 2 -> 2±2
  })
})
