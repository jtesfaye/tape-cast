import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TradeEmbedProjection, TradeEmbedReport, TradeWindow } from '@shared/tradeEmbed'

const ws = vi.hoisted(() => ({
  tradeEmbedPythonStatus: vi.fn(),
  tradeEmbedListRuns: vi.fn(),
  tradeEmbedConvert: vi.fn(),
  tradeEmbedCancelConvert: vi.fn(),
  tradeEmbedOpenRun: vi.fn(),
  tradeEmbedReport: vi.fn(),
  tradeEmbedProjection: vi.fn(),
  tradeEmbedDivergentPairs: vi.fn(),
  tradeEmbedNeighbors: vi.fn(),
  tradeEmbedWindows: vi.fn(),
  onTradeEmbedProgress: vi.fn(),
  setSettings: vi.fn(),
  pickTradeEmbedPython: vi.fn()
}))
vi.mock('../services', () => ({ workspace: ws }))

const backtest = vi.hoisted(() => ({
  result: null as null | { trades: { id: string }[]; meta?: { timeframe?: string } },
  lastConfig: { timeframe: '5m' }
}))
vi.mock('./useBacktestStore', () => ({
  useBacktestStore: { getState: () => backtest }
}))
vi.mock('./useAppStore', () => ({
  useAppStore: { getState: () => ({ setActiveView: vi.fn() }) }
}))

import { useTradeEmbedStore } from './useTradeEmbedStore'

const report: TradeEmbedReport = {
  meta: {
    run_id: 'run-1',
    trade_count: 2,
    timeframes: { exec: '5m', inter: '15m', higher: '1h', combo: '5m+15m' },
    spaces: ['vec_regime', 'vec_exec', 'vec_inter', 'vec_higher', 'vec_path'],
    created_at: '2026-12-24T00:00:00Z'
  },
  retrieval: { k: 8 },
  clustering: { n_clusters: 2 },
  confounders: null,
  dual_space: { score: 0.3 },
  skipped_toxicity: null
}

const projection: TradeEmbedProjection = {
  method: 'pca',
  space: 'hybrid',
  points: [
    {
      trade_id: 'T-001', x: 0, y: 0, cluster_id: 0, side: 'LONG', pnl: -5.8, pnl_points: -0.06,
      r_multiple: -0.01, mae: -0.19, mfe: 0.22, entry_time: 1, exit_time: 2, exit_reason: 'signal', tags: []
    }
  ],
  clusters: [{ cluster_id: 0, label: 'cluster 0', count: 1, win_rate: 0, avg_pnl: -5.8, net_pnl: -5.8, avg_r: -0.01, centroid: [0, 0] }]
}

const windowT001: TradeWindow = {
  trade_id: 'T-001', side: 'LONG', entry_time: 1, exit_time: 2, entry_price: 1, exit_price: 2,
  stop_loss: 0.5, take_profit: null, pnl: -5.8, pnl_points: -0.06, r_multiple: -0.01, mae: -0.19, mfe: 0.22,
  exit_reason: 'signal', cluster_id: 0, tags: [], window_tf: '1m',
  bars: [[1, 1, 2, 0.5, 1.5, 10]], entry_bar_time: 1, exit_bar_time: 2
}

const initial = useTradeEmbedStore.getState()

beforeEach(() => {
  vi.clearAllMocks()
  useTradeEmbedStore.setState({ ...initial, pairs: [] }, true)
  ws.tradeEmbedPythonStatus.mockResolvedValue({ path: '/te/python', configured: true, exists: true })
  ws.tradeEmbedListRuns.mockResolvedValue([])
  ws.onTradeEmbedProgress.mockReturnValue(() => undefined)
  ws.tradeEmbedReport.mockResolvedValue(report)
  ws.tradeEmbedProjection.mockResolvedValue(projection)
  ws.tradeEmbedDivergentPairs.mockResolvedValue({
    pairs: [{ trade_a_id: 'T-001', trade_b_id: 'T-002', pre_entry_similarity: 0.9, path_similarity: 0.2, pnl_diff: 10, r_diff: 0.2, summary: 'divergent' }]
  })
  ws.tradeEmbedNeighbors.mockResolvedValue({
    query: windowT001,
    neighbors: [{ ...windowT001, trade_id: 'T-002', rank: 1, similarity: 0.88, distance: 0.12 }]
  })
  ws.tradeEmbedWindows.mockResolvedValue({ windows: [windowT001, { ...windowT001, trade_id: 'T-002' }] })
  ws.tradeEmbedOpenRun.mockResolvedValue({
    id: 'run-1', dir: '/runs/run-1', createdAt: 1, tradeCount: 2, strategy: 'ema_cross.py', timeframe: '5m', label: 'run-1'
  })
  backtest.result = { trades: [{ id: 'T-001' }], meta: { timeframe: '5m' } }
})

describe('useTradeEmbedStore', () => {
  it('init loads python status and saved runs', async () => {
    ws.tradeEmbedListRuns.mockResolvedValue([
      { id: 'run-1', dir: '/r', createdAt: 1, tradeCount: 2, strategy: 'ema', timeframe: '5m', label: 'run-1' }
    ])
    await useTradeEmbedStore.getState().init()
    expect(useTradeEmbedStore.getState().python.configured).toBe(true)
    expect(useTradeEmbedStore.getState().runs).toHaveLength(1)
  })

  it('opens a run and loads report, projection, neighbors, and divergent pairs', async () => {
    await useTradeEmbedStore.getState().openRun('run-1')
    const s = useTradeEmbedStore.getState()
    expect(s.activeRun?.id).toBe('run-1')
    expect(s.report?.meta.trade_count).toBe(2)
    expect(s.projection?.points[0].trade_id).toBe('T-001')
    expect(s.pairs).toHaveLength(1)
    expect(s.selectedTradeId).toBe('T-001')
    expect(s.neighbors[0].trade_id).toBe('T-002')
  })

  it('converts the current backtest then opens the new run', async () => {
    ws.tradeEmbedConvert.mockResolvedValue({
      id: 'run-1', dir: '/r', createdAt: 1, tradeCount: 1, strategy: 'ema', timeframe: '5m', label: 'run-1'
    })
    await useTradeEmbedStore.getState().analyzeCurrentBacktest()
    expect(ws.tradeEmbedConvert).toHaveBeenCalled()
    expect(ws.tradeEmbedOpenRun).toHaveBeenCalledWith('run-1')
    expect(useTradeEmbedStore.getState().converting).toBe(false)
  })

  it('asks for the trade-embed Python path when it is not configured', async () => {
    ws.tradeEmbedPythonStatus.mockResolvedValue({ path: null, configured: false, exists: false })
    await useTradeEmbedStore.getState().analyzeCurrentBacktest()
    expect(ws.tradeEmbedConvert).not.toHaveBeenCalled()
    expect(useTradeEmbedStore.getState().error?.message).toMatch(/trade-embed Python path/)
  })

  it('selecting a divergent pair loads both windows', async () => {
    await useTradeEmbedStore.getState().openRun('run-1')
    await useTradeEmbedStore.getState().selectPair(useTradeEmbedStore.getState().pairs[0])
    expect(ws.tradeEmbedWindows).toHaveBeenCalledWith(expect.objectContaining({ trade_ids: ['T-001', 'T-002'] }))
    expect(useTradeEmbedStore.getState().pairWindows).toHaveLength(2)
    expect(useTradeEmbedStore.getState().tab).toBe('pairs')
  })
})
