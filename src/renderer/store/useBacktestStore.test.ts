import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_MAX_BARS, DEFAULT_SETTINGS, type BacktestResultPayload } from '@shared/types'

const ws = vi.hoisted(() => ({
  getSettings: vi.fn(),
  runBacktestConfig: vi.fn()
}))
vi.mock('../services', () => ({ workspace: ws }))

import { WorkspaceError } from '../services/WorkspaceService'
import { useAppStore } from './useAppStore'
import { buildBacktestConfig, useBacktestStore } from './useBacktestStore'

const STRAT = '/repo/strategies/ema_cross.py'
const bar = { time: 1, open: 1, high: 2, low: 0.5, close: 1.5, volume: 1 }
const loadMeta = {
  source: '/data', timeframe: '5m' as const, start: null, end: null, bar_count: 2, total_bars_available: 2,
  first_time: 1000, last_time: 2000, truncated: false, cache_hit: true, elapsed_ms: 1, window_days: 1
}
const payload = (error: string | null = null): BacktestResultPayload => ({
  summary: { net_pnl: 12, win_rate: 0.5, profit_factor: null, max_drawdown: -3, total_trades: 2 },
  equity_curve: [],
  trades: [],
  meta: { strategy: 'EmaCross', script_name: 'ema_cross.py', error }
})

const initialApp = useAppStore.getState()
const initialStore = useBacktestStore.getState()

async function ready() {
  await useBacktestStore.getState().init()
}

beforeEach(() => {
  vi.clearAllMocks()
  useAppStore.setState({ ...initialApp }, true)
  useBacktestStore.setState({ ...initialStore }, true)
  useAppStore.setState({ bars: [bar, bar], meta: loadMeta, barsTimeframe: '15m', datasetPath: '/data', loading: false })
  ws.getSettings.mockResolvedValue({
    ...DEFAULT_SETTINGS,
    activeStrategyPath: STRAT,
    strategyParams: { [STRAT]: { fast: 5 } }
  })
})

describe('buildBacktestConfig', () => {
  it('pins the chart window and omits null bounds', () => {
    const c = buildBacktestConfig({ strategyPath: STRAT, source: '/d', timeframe: '5m', start: 1, end: null })
    expect(c).toEqual({ strategy: STRAT, source: '/d', timeframe: '5m', start: 1, max_bars: DEFAULT_MAX_BARS, params: {} })
  })
})

describe('useBacktestStore', () => {
  it('init loads the strategy and its params from settings (once)', async () => {
    await ready()
    await useBacktestStore.getState().init()
    expect(ws.getSettings).toHaveBeenCalledTimes(1)
    expect(useBacktestStore.getState().strategyPath).toBe(STRAT)
  })

  it('run sends a config built from the chart state and stores the result', async () => {
    await ready()
    ws.runBacktestConfig.mockResolvedValue(payload())
    await useBacktestStore.getState().run()
    expect(ws.runBacktestConfig).toHaveBeenCalledWith({
      strategy: STRAT, source: '/data', timeframe: '15m', start: 1000, end: 2000,
      max_bars: DEFAULT_MAX_BARS, params: { fast: 5 }
    })
    const s = useBacktestStore.getState()
    expect(s.status.kind).toBe('done')
    expect(s.result?.summary.net_pnl).toBe(12)
  })

  it('a strategy error (meta.error) becomes an error status and keeps the previous result', async () => {
    await ready()
    ws.runBacktestConfig.mockResolvedValueOnce(payload())
    await useBacktestStore.getState().run()
    ws.runBacktestConfig.mockResolvedValueOnce(payload('Traceback...\nValueError: boom'))
    await useBacktestStore.getState().run()
    const s = useBacktestStore.getState()
    expect(s.status).toMatchObject({ kind: 'error', message: 'ValueError: boom' })
    expect(s.result?.summary.net_pnl).toBe(12)
  })

  it('runner failures (rejections) become an error status', async () => {
    await ready()
    ws.runBacktestConfig.mockRejectedValue(new WorkspaceError('PYTHON_FAILED', 'worker died', 'stderr'))
    await useBacktestStore.getState().run()
    const s = useBacktestStore.getState()
    expect(s.status.kind).toBe('error')
    expect(s.status.kind === 'error' && s.status.message).toContain('worker died')
  })

  it('refuses to run without a strategy or without loaded bars', async () => {
    await useBacktestStore.getState().run()
    expect(useBacktestStore.getState().status).toMatchObject({ kind: 'error', message: 'No strategy selected' })
    await ready()
    useAppStore.setState({ bars: [], loading: false })
    await useBacktestStore.getState().run()
    expect(useBacktestStore.getState().status).toMatchObject({ kind: 'error', message: 'Market data is not loaded yet' })
    expect(ws.runBacktestConfig).not.toHaveBeenCalled()
  })

  it('ignores a second run while one is in flight', async () => {
    await ready()
    let resolve!: (p: BacktestResultPayload) => void
    ws.runBacktestConfig.mockReturnValue(new Promise<BacktestResultPayload>((r) => (resolve = r)))
    const first = useBacktestStore.getState().run()
    await useBacktestStore.getState().run()
    expect(ws.runBacktestConfig).toHaveBeenCalledTimes(1)
    expect(useBacktestStore.getState().status.kind).toBe('running')
    resolve(payload())
    await first
    expect(useBacktestStore.getState().status.kind).toBe('done')
  })

  it('an ABORTED run goes back to idle', async () => {
    await ready()
    ws.runBacktestConfig.mockRejectedValue(new WorkspaceError('ABORTED', 'superseded'))
    await useBacktestStore.getState().run()
    expect(useBacktestStore.getState().status.kind).toBe('idle')
  })
})
