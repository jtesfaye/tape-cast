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

  it('drawer width and terminal panel: defaults, and out-of-range values are clamped', () => {
    const fresh = sanitize({})
    expect(fresh.drawerWidth).toBe(384)
    expect(fresh.terminalOpen).toBe(false)
    expect(fresh.terminalHeight).toBe(240)
    const s = sanitize({ drawerWidth: 500.2, terminalOpen: true, terminalHeight: 300 })
    expect(s.drawerWidth).toBe(500)
    expect(s.terminalOpen).toBe(true)
    expect(s.terminalHeight).toBe(300)
    expect(sanitize({ drawerWidth: 10, terminalHeight: 9, terminalOpen: 'yes' as never }).drawerWidth).toBe(280)
    expect(sanitize({ drawerWidth: 10, terminalHeight: 9 }).terminalHeight).toBe(120)
    expect(sanitize({ drawerWidth: 9000 }).drawerWidth).toBe(720)
    expect(sanitize({ terminalOpen: 'yes' as never }).terminalOpen).toBe(false)
  })
})
