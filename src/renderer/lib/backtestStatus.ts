import type { BacktestStatus } from '../store/useBacktestStore'

/** Exact pill texts: Idle | Running… | Done 195ms | Error */
export function backtestStatusText(s: BacktestStatus): string {
  switch (s.kind) {
    case 'idle':
      return 'Idle'
    case 'running':
      return 'Running…'
    case 'done':
      return `Done ${Math.round(s.ms)}ms`
    case 'error':
      return 'Error'
  }
}

/** Tailwind background class of the status dot. */
export function backtestDotClass(s: BacktestStatus): string {
  switch (s.kind) {
    case 'idle':
      return 'bg-muted/60'
    case 'running':
      return 'bg-amber-400 animate-pulse'
    case 'done':
      return 'bg-emerald-400'
    case 'error':
      return 'bg-red-500'
  }
}
