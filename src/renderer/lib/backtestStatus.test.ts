import { describe, expect, it } from 'vitest'
import { backtestDotClass, backtestStatusText } from './backtestStatus'

describe('backtest status pill', () => {
  it('has the exact texts', () => {
    expect(backtestStatusText({ kind: 'idle' })).toBe('Idle')
    expect(backtestStatusText({ kind: 'running', startedAt: 1 })).toBe('Running…')
    expect(backtestStatusText({ kind: 'done', ms: 194.6 })).toBe('Done 195ms')
    expect(backtestStatusText({ kind: 'error', message: 'x', traceback: 'x' })).toBe('Error')
  })

  it('colours the dot by state', () => {
    expect(backtestDotClass({ kind: 'done', ms: 1 })).toContain('emerald')
    expect(backtestDotClass({ kind: 'error', message: '', traceback: '' })).toContain('red')
    expect(backtestDotClass({ kind: 'running', startedAt: 1 })).toContain('amber')
  })
})
