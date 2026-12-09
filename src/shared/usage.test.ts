import { describe, expect, it } from 'vitest'
import { formatCountdown, formatReset, normalizeUtilization, usageAmber, usageBanner } from './usage'

describe('usage countdown', () => {
  it('formats a Chicago reset and a live countdown', () => {
    const resetsAt = Date.parse('2026-12-09T18:50:00Z') / 1000
    const now = Date.parse('2026-12-09T16:46:00Z')
    const parts = formatReset(resetsAt, now, 'America/Chicago')
    expect(parts.clock).toBe('12:50 PM')
    expect(parts.zoneName).toMatch(/CST|GMT-6/)
    expect(parts.countdown).toBe('2 h 4 m')
    expect(parts.pending).toBe(true)
    expect(usageBanner('raw json should not leak', resetsAt, now)).toBe(
      `Claude usage limit reached. Resets ${parts.clock} ${parts.zoneName} (in 2 h 4 m).`
    )
  })

  it('counts down minutes and seconds and treats percents as fractions', () => {
    expect(formatCountdown(45)).toBe('45 s')
    expect(formatCountdown(0)).toBe('now')
    expect(normalizeUtilization(0.42)).toBe(0.42)
    expect(normalizeUtilization(80)).toBe(0.8)
    expect(usageAmber(0.8)).toBe(true)
    expect(usageAmber(0.79)).toBe(false)
  })
})
