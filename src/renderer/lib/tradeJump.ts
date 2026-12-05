export interface LogicalRange {
  from: number
  to: number
}

/**
 * The visible range after "go to this trade": the SAME width as now (the zoom level never changes, only the
 * position), centred on the middle of the trade (entry bar .. exit bar, logical bar indices).
 */
export function centeredRange(current: LogicalRange, entryPos: number, exitPos: number): LogicalRange {
  const width = current.to - current.from
  const centre = (Math.min(entryPos, exitPos) + Math.max(entryPos, exitPos)) / 2
  return { from: centre - width / 2, to: centre + width / 2 }
}

export const easeInOutCubic = (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)

/** Interpolate the position (not the width: both ends move by the same amount, so the zoom stays exact). */
export function lerpRange(a: LogicalRange, b: LogicalRange, k: number): LogicalRange {
  const width = a.to - a.from
  const from = a.from + (b.from - a.from) * k
  return { from, to: from + width }
}

export interface RangeScale {
  getVisibleLogicalRange(): LogicalRange | null
  setVisibleLogicalRange(r: LogicalRange): void
}

export interface AnimateDeps {
  now: () => number
  raf: (cb: () => void) => unknown
}

let token = 0
const realDeps: AnimateDeps = { now: () => performance.now(), raf: (cb) => requestAnimationFrame(() => cb()) }

/**
 * Smoothly scroll the chart to `target` over `ms` (ease in/out). A newer animation cancels the previous one.
 * Resolves when the final range has been set (or the animation was superseded). Zero duration jumps at once.
 */
export function animateToRange(scale: RangeScale, target: LogicalRange, ms = 280, deps: AnimateDeps = realDeps): Promise<void> {
  const mine = ++token
  const start = scale.getVisibleLogicalRange()
  if (!start || ms <= 0) {
    scale.setVisibleLogicalRange(target)
    return Promise.resolve()
  }
  const t0 = deps.now()
  return new Promise((resolve) => {
    const step = (): void => {
      if (mine !== token) return resolve() // superseded
      const k = Math.min(1, (deps.now() - t0) / ms)
      scale.setVisibleLogicalRange(k >= 1 ? target : lerpRange(start, target, easeInOutCubic(k)))
      if (k >= 1) resolve()
      else deps.raf(step)
    }
    deps.raf(step)
  })
}
