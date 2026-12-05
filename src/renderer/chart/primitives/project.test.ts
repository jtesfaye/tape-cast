import { describe, expect, it } from 'vitest'
import { logicalToX, type LogicalToX } from './project'

/** Mimics lightweight-charts: integer indices only, non-integers give 0 (the bug this guards against). */
const libraryLike = (barSpacing: number, rightmostIndex: number, width: number): LogicalToX => ({
  logicalToCoordinate: (i) => (Number.isInteger(i) ? width - (rightmostIndex - i + 0.5) * barSpacing - 1 : 0)
})

describe('logicalToX', () => {
  const ts = libraryLike(10, 100, 500) // bar 100 centred at x = 494, 10 px per bar

  it('integer positions are passed straight through', () => {
    expect(logicalToX(ts, 100)).toBe(494)
    expect(logicalToX(ts, 99)).toBe(484)
  })

  it('half-bar edges interpolate between neighbouring bars (the library alone would return 0)', () => {
    expect(ts.logicalToCoordinate(99.5)).toBe(0) // documents the library behaviour
    expect(logicalToX(ts, 99.5)).toBe(489) // left edge of bar 100
    expect(logicalToX(ts, 100.5)).toBe(499) // right edge of bar 100
    expect(logicalToX(ts, 90.25)).toBeCloseTo(494 - 9.75 * 10, 6)
  })

  it('works far off-screen (negative and beyond the data)', () => {
    expect(logicalToX(ts, -9999.5)).toBeCloseTo(494 - 10 * 10099.5, 6)
    expect(logicalToX(ts, 5000.5)).toBeCloseTo(494 + 10 * 4900.5, 6)
  })

  it('null when the time scale is not ready', () => {
    expect(logicalToX({ logicalToCoordinate: () => null }, 3.5)).toBeNull()
    expect(logicalToX({ logicalToCoordinate: (i) => (i === 3 ? 10 : null) }, 3.5)).toBeNull()
  })
})
