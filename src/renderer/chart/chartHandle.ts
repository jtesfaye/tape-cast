import type { ChartLike } from './applyOverlays'

/** The live chart instance (set by ChartView) so the smoke test can inspect the real viewport. */
let current: ChartLike | null = null

export function setChartHandle(chart: ChartLike | null): void {
  current = chart
}

export function getChartHandle(): ChartLike | null {
  return current
}

type Stats = { zones: number; levels: number }
let stats: (() => Stats) | null = null

export function setOverlayStatsSource(fn: (() => Stats) | null): void {
  stats = fn
}

/** How many zone boxes / level rays the last paint put on screen (smoke test). */
export function getOverlayStats(): Stats {
  return stats ? stats() : { zones: 0, levels: 0 }
}
