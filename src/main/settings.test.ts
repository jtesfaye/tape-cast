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
    expect(fresh.drawerOpen).toBe(true)
    expect(fresh.drawerWidth).toBe(384)
    expect(fresh.terminalOpen).toBe(false)
    expect(fresh.terminalHeight).toBe(240)
    expect(sanitize({ drawerOpen: false }).drawerOpen).toBe(false)
    const s = sanitize({ drawerWidth: 500.2, terminalOpen: true, terminalHeight: 300 })
    expect(s.drawerWidth).toBe(500)
    expect(s.terminalOpen).toBe(true)
    expect(s.terminalHeight).toBe(300)
    expect(sanitize({ drawerWidth: 10, terminalHeight: 9, terminalOpen: 'yes' as never }).drawerWidth).toBe(280)
    expect(sanitize({ drawerWidth: 10, terminalHeight: 9 }).terminalHeight).toBe(120)
    expect(sanitize({ drawerWidth: 9000 }).drawerWidth).toBe(720)
    expect(sanitize({ terminalOpen: 'yes' as never }).terminalOpen).toBe(false)
  })

  it('chat defaults: Chat view, ask permission, badge-only after an edit, and the allow-list drops skip-permissions', () => {
    const fresh = sanitize({})
    expect(fresh.activeView).toBe('chat')
    expect(fresh.sidebarWidth).toBe(260)
    expect(fresh.agentPermissionMode).toBe('ask')
    expect(fresh.agentAfterEdit).toBe('badge')
    expect(fresh.showTurnCost).toBe(false)
    expect(fresh.agentAutoRetry).toBe(false)
    expect(fresh.agentAllowedTools).toContain('Read')
    const custom = sanitize({
      activeView: 'chart',
      sidebarWidth: 10,
      agentPermissionMode: 'auto-edit',
      agentAfterEdit: 'switch',
      showTurnCost: true,
      agentAutoRetry: true,
      agentAllowedTools: ['Bash(git:*)', '--dangerously-skip-permissions', 'no spaces', 'Edit']
    })
    expect(custom.activeView).toBe('chart')
    expect(custom.sidebarWidth).toBe(200)
    expect(custom.agentPermissionMode).toBe('auto-edit')
    expect(custom.agentAfterEdit).toBe('switch')
    expect(custom.agentAllowedTools).toEqual(['Bash(git:*)', 'Edit'])
    expect(sanitize({ activeView: 'lab' as never }).activeView).toBe('chat')
    expect(sanitize({ activeView: 'backtest' }).activeView).toBe('backtest')
    expect(sanitize({ activeView: 'trade-embed' }).activeView).toBe('trade-embed')
  })

  it('keeps a trade-embed Python path and drops a non-string', () => {
    expect(sanitize({}).tradeEmbedPythonPath).toBeNull()
    expect(sanitize({ tradeEmbedPythonPath: '/opt/trade-embed/.venv/bin/python' }).tradeEmbedPythonPath).toBe(
      '/opt/trade-embed/.venv/bin/python'
    )
    expect(sanitize({ tradeEmbedPythonPath: 12 as never }).tradeEmbedPythonPath).toBeNull()
    expect(sanitize({ tradeEmbedPythonPath: null }).tradeEmbedPythonPath).toBeNull()
  })

  it('keeps a custom date range and drops one that cannot be a range', () => {
    const ok = sanitize({ rangePreset: 'custom', customRange: { start: '2024-01-08', end: '2024-03-01' } })
    expect(ok.rangePreset).toBe('custom')
    expect(ok.customRange).toEqual({ start: '2024-01-08', end: '2024-03-01' })
    expect(sanitize({ rangePreset: '30d', customRange: { start: '2024-01-08', end: '2024-01-10' } }).customRange).toEqual({
      start: '2024-01-08',
      end: '2024-01-10'
    })
    const reversed = sanitize({ rangePreset: 'custom', customRange: { start: '2024-03-01', end: '2024-01-08' } })
    expect(reversed.rangePreset).toBe('auto')
    expect(reversed.customRange).toBeNull()
    expect(sanitize({ rangePreset: 'custom' }).rangePreset).toBe('auto')
    expect(sanitize({ rangePreset: 'nope' as never }).rangePreset).toBe('auto')
    expect(sanitize({ customRange: { start: '2024-02-31', end: '2024-03-01' } }).customRange).toBeNull()
    expect(sanitize({ customRange: { start: ' 2024-01-08 ', end: '2024-01-10' } }).customRange).toEqual({
      start: '2024-01-08',
      end: '2024-01-10'
    })
  })

  it('keeps the saved indicator script and per-script parameter overrides', () => {
    const s = sanitize(
      {
        activeScriptPath: '/repo/indicators/demo_all.py',
        scriptParams: { '/repo/indicators/demo_all.py': { ema_length: 30, fvg_fill_on: true } }
      },
      '/repo/indicators/ema.py'
    )
    expect(s.activeScriptPath).toBe('/repo/indicators/demo_all.py')
    expect(s.scriptParams).toEqual({ '/repo/indicators/demo_all.py': { ema_length: 30, fvg_fill_on: true } })
  })
})
