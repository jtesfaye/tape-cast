import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_MAX_BARS,
  DEFAULT_SETTINGS,
  type BacktestResultPayload,
  type BacktestTrade,
  type ParamSpecInfo,
  type ScriptChangeEvent
} from '@shared/types'

const ws = vi.hoisted(() => ({
  getSettings: vi.fn(),
  setSettings: vi.fn(),
  runBacktestConfig: vi.fn(),
  describeScript: vi.fn(),
  watchScript: vi.fn(),
  pickScript: vi.fn()
}))
vi.mock('../services', () => ({ workspace: ws }))
const jump = vi.hoisted(() => ({ jumpToTrade: vi.fn() }))
vi.mock('../chart/jumpToTrade', () => jump)

import { WorkspaceError } from '../services/WorkspaceService'
import { useAppStore } from './useAppStore'
import { useScriptStore } from './useScriptStore'
import { buildBacktestConfig, FILE_DEBOUNCE_MS, PARAM_DEBOUNCE_MS, useBacktestStore } from './useBacktestStore'

const STRAT = '/repo/strategies/ema_cross.py'
const bar = { time: 1, open: 1, high: 2, low: 0.5, close: 1.5, volume: 1 }
const loadMeta = {
  source: '/data', timeframe: '5m' as const, start: null, end: null, bar_count: 2, total_bars_available: 2,
  first_time: 1000, last_time: 2000, truncated: false, cache_hit: true, elapsed_ms: 1, window_days: 1
}
const trade = (id: string, pnl = 10): BacktestTrade => ({
  id, side: 'LONG', entry_time: 1000, entry_price: 1, exit_time: 1500, exit_price: 2, stop_loss: null, take_profit: null, pnl, tags: []
})
const payload = (error: string | null = null, trades: BacktestTrade[] = []): BacktestResultPayload => ({
  summary: { net_pnl: 12, win_rate: 0.5, profit_factor: null, max_drawdown: -3, total_trades: trades.length },
  equity_curve: [],
  trades,
  meta: { strategy: 'EmaCross', script_name: 'ema_cross.py', error }
})

const FAST: ParamSpecInfo = { name: 'fast', default: 9, type: 'int', min: 2, max: 100, step: 1, choices: null, label: 'Fast EMA' }
const initialApp = useAppStore.getState()
const initialScript = useScriptStore.getState()
const initialStore = useBacktestStore.getState()
let fileChange: ((e: ScriptChangeEvent) => void) | undefined
const unwatch = vi.fn()

async function ready() {
  await useBacktestStore.getState().init()
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
  fileChange = undefined
  useAppStore.setState({ ...initialApp }, true)
  useScriptStore.setState({ ...initialScript }, true)
  useBacktestStore.getState().dispose()
  useBacktestStore.setState({ ...initialStore }, true)
  useAppStore.setState({ bars: [bar, bar], meta: loadMeta, barsTimeframe: '15m', datasetPath: '/data', loading: false })
  ws.getSettings.mockResolvedValue({
    ...DEFAULT_SETTINGS,
    activeStrategyPath: STRAT,
    strategyParams: { [STRAT]: { fast: 5 } }
  })
  ws.setSettings.mockResolvedValue({})
  ws.describeScript.mockResolvedValue({ script_name: 'ema_cross.py', params: [FAST], error: null })
  ws.watchScript.mockImplementation((_p: string, cb: (e: ScriptChangeEvent) => void) => {
    fileChange = cb
    return unwatch
  })
})
afterEach(() => {
  useBacktestStore.getState().dispose()
  vi.useRealTimers()
})

const saved = (): ScriptChangeEvent => ({ scriptPath: STRAT, seq: 1, detectedAt: 0, mtimeMs: 1, detectLatencyMs: 5 })

describe('buildBacktestConfig', () => {
  it('pins the chart window and omits null bounds', () => {
    const c = buildBacktestConfig({ strategyPath: STRAT, source: '/d', timeframe: '5m', start: 1, end: null })
    expect(c).toEqual({ strategy: STRAT, source: '/d', timeframe: '5m', start: 1, max_bars: DEFAULT_MAX_BARS, params: {} })
  })
})

describe('init / run', () => {
  it('init loads strategy, params and trade colours from settings, watches the strategy file (slot "strategy") once', async () => {
    await ready()
    await useBacktestStore.getState().init()
    expect(ws.getSettings).toHaveBeenCalledTimes(1)
    const s = useBacktestStore.getState()
    expect(s.strategyPath).toBe(STRAT)
    expect(s.paramOverrides).toEqual({ fast: 5 })
    expect(s.tradeWinColor).toBe(DEFAULT_SETTINGS.tradeWinColor)
    expect(ws.watchScript).toHaveBeenCalledWith(STRAT, expect.any(Function), 'strategy')
    expect(ws.describeScript).toHaveBeenCalledWith(STRAT)
  })

  it('run sends a config built from the chart state and stores the result; a button run opens Tab B', async () => {
    await ready()
    useAppStore.setState({ drawerOpen: false, drawerTab: 'script' })
    ws.runBacktestConfig.mockResolvedValue(payload(null, [trade('T-001')]))
    await useBacktestStore.getState().run()
    expect(ws.runBacktestConfig).toHaveBeenCalledWith({
      strategy: STRAT, source: '/data', timeframe: '15m', start: 1000, end: 2000,
      max_bars: DEFAULT_MAX_BARS, params: { fast: 5 }
    })
    const s = useBacktestStore.getState()
    expect(s.status.kind).toBe('done')
    expect(s.result?.trades).toHaveLength(1)
    expect(s.lastConfig?.timeframe).toBe('15m')
    expect(s.lastCustomRange).toBeNull()
    expect(useAppStore.getState().drawerTab).toBe('results')
    expect(useAppStore.getState().drawerOpen).toBe(true)
  })

  it('a custom chart window is recorded so Results can show those dates', async () => {
    await ready()
    useAppStore.setState({
      rangePreset: 'custom',
      customRange: { start: '2024-01-08', end: '2024-01-12' },
      meta: { ...loadMeta, truncated: true }
    })
    ws.runBacktestConfig.mockResolvedValue(payload(null, [trade('T-001')]))
    await useBacktestStore.getState().run()
    expect(useBacktestStore.getState().lastCustomRange).toEqual({
      start: '2024-01-08',
      end: '2024-01-12',
      truncated: true
    })
    expect(ws.runBacktestConfig).toHaveBeenCalledWith(expect.objectContaining({ start: 1000, end: 2000 }))
  })

  it('a strategy error (meta.error) becomes an error status and keeps the previous result', async () => {
    await ready()
    ws.runBacktestConfig.mockResolvedValueOnce(payload(null, [trade('T-001')]))
    await useBacktestStore.getState().run()
    ws.runBacktestConfig.mockResolvedValueOnce(payload('Traceback...\nValueError: boom'))
    await useBacktestStore.getState().run()
    const s = useBacktestStore.getState()
    expect(s.status).toMatchObject({ kind: 'error', message: 'ValueError: boom', traceback: 'Traceback...\nValueError: boom' })
    expect(s.result?.trades).toHaveLength(1)
  })

  it('runner failures (rejections) become an error status; ABORTED goes back to idle', async () => {
    await ready()
    ws.runBacktestConfig.mockRejectedValueOnce(new WorkspaceError('PYTHON_FAILED', 'worker died', 'stderr'))
    await useBacktestStore.getState().run()
    expect(useBacktestStore.getState().status).toMatchObject({ kind: 'error' })
    ws.runBacktestConfig.mockRejectedValueOnce(new WorkspaceError('ABORTED', 'superseded'))
    await useBacktestStore.getState().run()
    expect(useBacktestStore.getState().status.kind).toBe('idle')
  })

  it('a button press without a strategy / bars reports it; automatic triggers stay silent', async () => {
    await useBacktestStore.getState().run()
    expect(useBacktestStore.getState().status).toMatchObject({ kind: 'error', message: 'No strategy selected' })
    useBacktestStore.setState({ status: { kind: 'idle' } })
    await useBacktestStore.getState().run('file')
    expect(useBacktestStore.getState().status.kind).toBe('idle')
    await ready()
    useAppStore.setState({ bars: [], loading: false })
    await useBacktestStore.getState().run()
    expect(useBacktestStore.getState().status).toMatchObject({ kind: 'error', message: 'Market data is not loaded yet' })
    expect(ws.runBacktestConfig).not.toHaveBeenCalled()
  })

  it('a button press during a run is ignored; a save during a run queues exactly one more run', async () => {
    await ready()
    let resolve!: (p: BacktestResultPayload) => void
    ws.runBacktestConfig.mockReturnValueOnce(new Promise<BacktestResultPayload>((r) => (resolve = r)))
    const first = useBacktestStore.getState().run()
    await useBacktestStore.getState().run() // button: ignored
    await useBacktestStore.getState().run('file')
    await useBacktestStore.getState().run('params') // coalesces with the pending one
    expect(ws.runBacktestConfig).toHaveBeenCalledTimes(1)
    expect(useBacktestStore.getState().status.kind).toBe('running')
    ws.runBacktestConfig.mockResolvedValueOnce(payload(null, [trade('T-009')]))
    resolve(payload())
    await first
    expect(ws.runBacktestConfig).toHaveBeenCalledTimes(2)
    expect(useBacktestStore.getState().result?.trades[0].id).toBe('T-009')
  })

  it('file-triggered runs do not switch the drawer tab', async () => {
    await ready()
    useAppStore.setState({ drawerTab: 'script' })
    ws.runBacktestConfig.mockResolvedValue(payload())
    await useBacktestStore.getState().run('file')
    expect(useAppStore.getState().drawerTab).toBe('script')
  })
})

describe('live loop (watch + params)', () => {
  it('a save re-runs after the debounce when Auto-Reload is on; bursts collapse into one run', async () => {
    await ready()
    ws.runBacktestConfig.mockResolvedValue(payload())
    fileChange!(saved())
    fileChange!(saved())
    expect(ws.runBacktestConfig).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(FILE_DEBOUNCE_MS + 10)
    await useBacktestStore.getState().whenIdle()
    expect(ws.runBacktestConfig).toHaveBeenCalledTimes(1)
    expect(useBacktestStore.getState().strategyRevision).toBeGreaterThanOrEqual(2)
  })

  it('with Auto-Reload off a save only refreshes the viewer and the params schema', async () => {
    await ready()
    useScriptStore.setState({ autoReload: false })
    fileChange!(saved())
    await vi.advanceTimersByTimeAsync(FILE_DEBOUNCE_MS + 10)
    expect(ws.runBacktestConfig).not.toHaveBeenCalled()
    expect(ws.describeScript).toHaveBeenCalledTimes(2) // init + save
  })

  it('param edits persist per strategy and re-run once after the debounce', async () => {
    await ready()
    ws.runBacktestConfig.mockResolvedValue(payload())
    const st = useBacktestStore.getState()
    st.setParam('fast', 3)
    st.setParam('fast', 4)
    expect(useBacktestStore.getState().paramOverrides).toEqual({ fast: 4 })
    await vi.advanceTimersByTimeAsync(PARAM_DEBOUNCE_MS + 10)
    await useBacktestStore.getState().whenIdle()
    expect(ws.setSettings).toHaveBeenCalledWith({ strategyParams: { [STRAT]: { fast: 4 } } })
    expect(ws.runBacktestConfig).toHaveBeenCalledTimes(1)
    expect(ws.runBacktestConfig.mock.calls[0][0].params).toEqual({ fast: 4 })
    useBacktestStore.getState().resetParams()
    await useBacktestStore.getState().whenIdle()
    expect(useBacktestStore.getState().paramOverrides).toEqual({})
    expect(ws.runBacktestConfig).toHaveBeenCalledTimes(2)
  })

  it('selecting another strategy clears the result, persists, re-watches and runs it with ITS params', async () => {
    await ready()
    ws.runBacktestConfig.mockResolvedValue(payload(null, [trade('T-001')]))
    await useBacktestStore.getState().run()
    ws.runBacktestConfig.mockClear()
    await useBacktestStore.getState().selectStrategy('/repo/strategies/other.py')
    await useBacktestStore.getState().whenIdle()
    const s = useBacktestStore.getState()
    expect(s.strategyPath).toBe('/repo/strategies/other.py')
    expect(ws.setSettings).toHaveBeenCalledWith({ activeStrategyPath: '/repo/strategies/other.py' })
    expect(unwatch).toHaveBeenCalled()
    expect(ws.watchScript).toHaveBeenLastCalledWith('/repo/strategies/other.py', expect.any(Function), 'strategy')
    expect(ws.runBacktestConfig).toHaveBeenCalledTimes(1)
    expect(ws.runBacktestConfig.mock.calls[0][0]).toMatchObject({ strategy: '/repo/strategies/other.py', params: {} })
  })

  it('a result that arrives after another strategy was selected is dropped', async () => {
    await ready()
    let resolve!: (p: BacktestResultPayload) => void
    ws.runBacktestConfig.mockReturnValueOnce(new Promise<BacktestResultPayload>((r) => (resolve = r)))
    const run = useBacktestStore.getState().run()
    useBacktestStore.setState({ strategyPath: '/repo/strategies/other.py', runSeq: useBacktestStore.getState().runSeq + 1 })
    resolve(payload(null, [trade('T-001')]))
    await run
    expect(useBacktestStore.getState().result).toBeNull()
  })
})

describe('trade selection', () => {
  const trades = [trade('T-001', 5), trade('T-002', -5), trade('T-003', 20)]
  const withResult = async () => {
    await ready()
    ws.runBacktestConfig.mockResolvedValue(payload(null, trades))
    await useBacktestStore.getState().run()
  }

  it('selectTrade highlights; jump only when asked, and only for real trades', async () => {
    await withResult()
    useBacktestStore.getState().selectTrade('T-002')
    expect(jump.jumpToTrade).not.toHaveBeenCalled()
    useBacktestStore.getState().selectTrade('T-003', true)
    expect(useBacktestStore.getState().selectedId).toBe('T-003')
    expect(jump.jumpToTrade).toHaveBeenCalledWith(expect.objectContaining({ id: 'T-003' }))
    useBacktestStore.getState().selectTrade(null, true)
    expect(jump.jumpToTrade).toHaveBeenCalledTimes(1)
  })

  it('Up/Down follow the DISPLAYED (sorted) order and jump to each trade', async () => {
    await withResult()
    useBacktestStore.getState().sortBy('pnl') // desc: T-003, T-001, T-002
    const st = useBacktestStore.getState()
    st.moveSelection(1)
    expect(useBacktestStore.getState().selectedId).toBe('T-003')
    st.moveSelection(1)
    expect(useBacktestStore.getState().selectedId).toBe('T-001')
    st.moveSelection(-1)
    expect(useBacktestStore.getState().selectedId).toBe('T-003')
    expect(jump.jumpToTrade).toHaveBeenCalledTimes(3)
  })

  it('the selection survives a re-run when the trade still exists, else it is cleared', async () => {
    await withResult()
    useBacktestStore.getState().selectTrade('T-002')
    ws.runBacktestConfig.mockResolvedValueOnce(payload(null, trades))
    await useBacktestStore.getState().run('file')
    expect(useBacktestStore.getState().selectedId).toBe('T-002')
    ws.runBacktestConfig.mockResolvedValueOnce(payload(null, [trade('T-001')]))
    await useBacktestStore.getState().run('file')
    expect(useBacktestStore.getState().selectedId).toBeNull()
  })
})

describe('trade colours / boxes (theme settings)', () => {
  it('are stored and persisted', async () => {
    await ready()
    useBacktestStore.getState().setTradeColors('#00ff00', undefined)
    useBacktestStore.getState().setShowTradeBoxes(false)
    expect(useBacktestStore.getState().tradeWinColor).toBe('#00ff00')
    expect(ws.setSettings).toHaveBeenCalledWith({ tradeWinColor: '#00ff00' })
    expect(ws.setSettings).toHaveBeenCalledWith({ showTradeBoxes: false })
  })
})
