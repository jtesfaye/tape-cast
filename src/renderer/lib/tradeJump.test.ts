import { describe, expect, it } from 'vitest'
import { animateToRange, centeredRange, easeInOutCubic, lerpRange } from './tradeJump'

describe('centeredRange', () => {
  it('keeps the visible width and centres on the middle of the trade', () => {
    const r = centeredRange({ from: 100, to: 250 }, 1000, 1010)
    expect(r.to - r.from).toBe(150)
    expect((r.from + r.to) / 2).toBe(1005)
  })

  it('works for reversed entry/exit and for targets left of the current view', () => {
    expect(centeredRange({ from: 5000, to: 5100 }, 20, 10)).toEqual({ from: -35, to: 65 })
  })
})

describe('lerp / easing', () => {
  it('interpolates the position and never changes the width', () => {
    const a = { from: 0, to: 100 }
    const b = { from: 1000, to: 1100 }
    for (const k of [0, 0.25, 0.5, 1]) {
      const r = lerpRange(a, b, k)
      expect(r.to - r.from).toBe(100)
      expect(r.from).toBeCloseTo(1000 * k, 9)
    }
    expect(easeInOutCubic(0)).toBe(0)
    expect(easeInOutCubic(1)).toBe(1)
    expect(easeInOutCubic(0.5)).toBe(0.5)
  })
})

type R = { from: number; to: number }

function fake(initial: R = { from: 0, to: 100 }) {
  let range: R | null = initial
  let now = 0
  const queue: (() => void)[] = []
  const seen: R[] = []
  return {
    scale: {
      getVisibleLogicalRange: () => range,
      setVisibleLogicalRange: (r: R) => {
        range = r
        seen.push(r)
      }
    },
    deps: { now: () => now, raf: (cb: () => void) => queue.push(cb) },
    tick: (dt: number) => {
      now += dt
      queue.splice(0).forEach((c) => c())
    },
    seen,
    get range() {
      return range
    }
  }
}

describe('animateToRange', () => {
  it('moves in steps, ends exactly on the target and keeps the width in every frame', async () => {
    const f = fake()
    const done = animateToRange(f.scale, { from: 500, to: 600 }, 200, f.deps)
    for (let i = 0; i < 6; i++) f.tick(50)
    await done
    expect(f.range).toEqual({ from: 500, to: 600 })
    expect(f.seen.length).toBeGreaterThan(2)
    expect(f.seen.every((r) => Math.abs(r.to - r.from - 100) < 1e-9)).toBe(true)
    const froms = f.seen.map((r) => r.from)
    expect(froms).toEqual([...froms].sort((a, b) => a - b))
  })

  it('a newer animation supersedes the older one', async () => {
    const f = fake()
    const first = animateToRange(f.scale, { from: 500, to: 600 }, 200, f.deps)
    const second = animateToRange(f.scale, { from: -300, to: -200 }, 200, f.deps)
    for (let i = 0; i < 6; i++) f.tick(50)
    await Promise.all([first, second])
    expect(f.range).toEqual({ from: -300, to: -200 })
  })

  it('jumps immediately with zero duration', async () => {
    const f = fake()
    await animateToRange(f.scale, { from: 7, to: 107 }, 0, f.deps)
    expect(f.range).toEqual({ from: 7, to: 107 })
  })
})
