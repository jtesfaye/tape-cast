import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }))

import { sanitize } from './settings'

describe('sanitize (backtest settings)', () => {
  it('defaults: strategy path from the caller, no params, 120 s timeout', () => {
    const s = sanitize({}, '/i/ema.py', '/s/ema_cross.py')
    expect(s.activeStrategyPath).toBe('/s/ema_cross.py')
    expect(s.strategyParams).toEqual({})
    expect(s.backtestTimeoutSec).toBe(120)
  })

  it('keeps valid values and drops invalid ones', () => {
    const s = sanitize(
      {
        activeStrategyPath: '/x/mine.py',
        strategyParams: { '/x/mine.py': { fast: 3, bad: null as never, ok: true }, '/y.py': 5 as never },
        backtestTimeoutSec: 30.4
      },
      null,
      '/s/ema_cross.py'
    )
    expect(s.activeStrategyPath).toBe('/x/mine.py')
    expect(s.strategyParams).toEqual({ '/x/mine.py': { fast: 3, ok: true } })
    expect(s.backtestTimeoutSec).toBe(30)
    expect(sanitize({ backtestTimeoutSec: 0 }).backtestTimeoutSec).toBe(120)
    expect(sanitize({ backtestTimeoutSec: 99999 }).backtestTimeoutSec).toBe(120)
    expect(sanitize({ activeStrategyPath: '' }, null, '/d.py').activeStrategyPath).toBe('/d.py')
  })
})
