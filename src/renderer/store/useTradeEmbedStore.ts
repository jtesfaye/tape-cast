import { create } from 'zustand'
import type { BacktestResultPayload, WorkshopErrorInfo } from '@shared/types'
import type {
  TradeEmbedColorBy,
  TradeEmbedDivergentPair,
  TradeEmbedMethod,
  TradeEmbedNeighbor,
  TradeEmbedProgress,
  TradeEmbedProjection,
  TradeEmbedPythonStatus,
  TradeEmbedReport,
  TradeEmbedRunInfo,
  TradeEmbedSpace,
  TradeWindow
} from '@shared/tradeEmbed'
import { workspace } from '../services'
import { WorkspaceError } from '../services/WorkspaceService'
import { useAppStore } from './useAppStore'
import { useBacktestStore } from './useBacktestStore'

export type TradeEmbedTab = 'map' | 'neighbors' | 'pairs' | 'diagnostics'

interface TradeEmbedState {
  python: TradeEmbedPythonStatus
  runs: TradeEmbedRunInfo[]
  activeRun: TradeEmbedRunInfo | null
  converting: boolean
  progress: TradeEmbedProgress | null
  error: WorkshopErrorInfo | null
  tab: TradeEmbedTab
  space: TradeEmbedSpace
  method: TradeEmbedMethod
  colorBy: TradeEmbedColorBy
  clusterFilter: number | null
  selectedTradeId: string | null
  selectedNeighborId: string | null
  selectedPair: TradeEmbedDivergentPair | null
  report: TradeEmbedReport | null
  projection: TradeEmbedProjection | null
  queryWindow: TradeWindow | null
  neighbors: TradeEmbedNeighbor[]
  pairWindows: TradeWindow[]
  neighborSpace: TradeEmbedSpace
  neighborK: number
  windowTf: string
  barsBefore: number
  barsAfter: number
  loading: boolean

  init: () => Promise<void>
  refreshPython: () => Promise<void>
  setPythonPath: (path: string | null) => Promise<void>
  browsePython: () => Promise<void>
  refreshRuns: () => Promise<void>
  analyzeCurrentBacktest: () => Promise<void>
  cancelConvert: () => Promise<void>
  openRun: (runId: string) => Promise<void>
  setTab: (tab: TradeEmbedTab) => void
  setSpace: (space: TradeEmbedSpace) => Promise<void>
  setMethod: (method: TradeEmbedMethod) => Promise<void>
  setColorBy: (colorBy: TradeEmbedColorBy) => void
  setClusterFilter: (id: number | null) => void
  selectTrade: (tradeId: string | null) => Promise<void>
  selectNeighbor: (tradeId: string | null) => void
  setNeighborQuery: (patch: Partial<Pick<TradeEmbedState, 'neighborSpace' | 'neighborK' | 'windowTf' | 'barsBefore' | 'barsAfter'>>) => Promise<void>
  selectPair: (pair: TradeEmbedDivergentPair | null) => Promise<void>
  pairs: TradeEmbedDivergentPair[]
}

let progressOff: (() => void) | null = null

function toError(e: unknown): WorkshopErrorInfo {
  if (e instanceof WorkspaceError) return { code: e.code, message: e.message, detail: e.detail }
  return { code: 'UNKNOWN', message: e instanceof Error ? e.message : String(e) }
}

export const useTradeEmbedStore = create<TradeEmbedState>((set, get) => {
  async function loadRunData(): Promise<void> {
    const { space, method } = get()
    set({ loading: true, error: null })
    try {
      const [report, projection, divergent] = await Promise.all([
        workspace.tradeEmbedReport(),
        workspace.tradeEmbedProjection({ space, method }),
        workspace.tradeEmbedDivergentPairs({ space, limit: 20 })
      ])
      set({
        report,
        projection,
        pairs: divergent.pairs,
        loading: false
      })
      const selected = get().selectedTradeId ?? projection.points[0]?.trade_id ?? null
      if (selected) await get().selectTrade(selected)
    } catch (e) {
      set({ loading: false, error: toError(e) })
    }
  }

  return {
    python: { path: null, configured: false, exists: false },
    runs: [],
    activeRun: null,
    converting: false,
    progress: null,
    error: null,
    tab: 'map',
    space: 'hybrid',
    method: 'pca',
    colorBy: 'cluster',
    clusterFilter: null,
    selectedTradeId: null,
    selectedNeighborId: null,
    selectedPair: null,
    report: null,
    projection: null,
    queryWindow: null,
    neighbors: [],
    pairWindows: [],
    neighborSpace: 'hybrid',
    neighborK: 8,
    windowTf: '1m',
    barsBefore: 50,
    barsAfter: 20,
    loading: false,
    pairs: [],

    init: async () => {
      progressOff?.()
      progressOff = workspace.onTradeEmbedProgress((p) => set({ progress: p }))
      await get().refreshPython()
      await get().refreshRuns()
    },

    refreshPython: async () => {
      try {
        set({ python: await workspace.tradeEmbedPythonStatus() })
      } catch (e) {
        set({ error: toError(e) })
      }
    },

    setPythonPath: async (path) => {
      await workspace.setSettings({ tradeEmbedPythonPath: path })
      await get().refreshPython()
    },

    browsePython: async () => {
      const path = await workspace.pickTradeEmbedPython()
      if (path) await get().setPythonPath(path)
    },

    refreshRuns: async () => {
      try {
        set({ runs: await workspace.tradeEmbedListRuns() })
      } catch (e) {
        set({ error: toError(e) })
      }
    },

    analyzeCurrentBacktest: async () => {
      const result = useBacktestStore.getState().result
      if (!result || result.trades.length === 0) {
        set({ error: { code: 'UNKNOWN', message: 'Run a backtest with trades before analyzing in Trade Embed.' } })
        useAppStore.getState().setActiveView('trade-embed')
        return
      }
      useAppStore.getState().setActiveView('trade-embed')
      await get().refreshPython()
      if (!get().python.configured || !get().python.exists) {
        set({
          error: {
            code: 'SPAWN_FAILED',
            message: 'Set the trade-embed Python path first. trade-embed uses its own virtualenv, separate from this app.'
          }
        })
        return
      }
      const cfg = useBacktestStore.getState().lastConfig
      set({ converting: true, progress: null, error: null })
      try {
        const run = await workspace.tradeEmbedConvert(result as BacktestResultPayload, {
          timeframe: cfg?.timeframe ?? result.meta?.timeframe,
          projectionMethod: get().method
        })
        await get().refreshRuns()
        set({ converting: false, progress: null })
        await get().openRun(run.id)
      } catch (e) {
        const err = toError(e)
        set({ converting: false, progress: null, error: err.code === 'ABORTED' ? null : err })
      }
    },

    cancelConvert: async () => {
      await workspace.tradeEmbedCancelConvert()
      set({ converting: false, progress: null })
    },

    openRun: async (runId) => {
      set({ loading: true, error: null, selectedTradeId: null, selectedNeighborId: null, selectedPair: null, pairWindows: [] })
      try {
        const run = await workspace.tradeEmbedOpenRun(runId)
        set({ activeRun: run })
        await loadRunData()
      } catch (e) {
        set({ loading: false, error: toError(e), activeRun: null })
      }
    },

    setTab: (tab) => set({ tab }),

    setSpace: async (space) => {
      set({ space, clusterFilter: null })
      if (!get().activeRun) return
      try {
        const projection = await workspace.tradeEmbedProjection({ space, method: get().method })
        set({ projection })
      } catch (e) {
        set({ error: toError(e) })
      }
    },

    setMethod: async (method) => {
      set({ method })
      if (!get().activeRun) return
      try {
        const projection = await workspace.tradeEmbedProjection({ space: get().space, method })
        set({ projection, method: (projection.method === 'umap' || projection.method === 'pca' ? projection.method : method) })
      } catch (e) {
        set({ error: toError(e) })
      }
    },

    setColorBy: (colorBy) => set({ colorBy }),
    setClusterFilter: (clusterFilter) => set({ clusterFilter }),

    selectTrade: async (tradeId) => {
      set({ selectedTradeId: tradeId, selectedNeighborId: null })
      if (!tradeId || !get().activeRun) {
        set({ queryWindow: null, neighbors: [] })
        return
      }
      try {
        const res = await workspace.tradeEmbedNeighbors({
          trade_id: tradeId,
          space: get().neighborSpace,
          k: get().neighborK,
          window_tf: get().windowTf,
          bars_before: get().barsBefore,
          bars_after: get().barsAfter
        })
        set({ queryWindow: res.query, neighbors: res.neighbors, selectedNeighborId: res.neighbors[0]?.trade_id ?? null })
      } catch (e) {
        set({ error: toError(e), queryWindow: null, neighbors: [] })
      }
    },

    selectNeighbor: (selectedNeighborId) => set({ selectedNeighborId }),

    setNeighborQuery: async (patch) => {
      set(patch)
      const id = get().selectedTradeId
      if (id) await get().selectTrade(id)
    },

    selectPair: async (pair) => {
      set({ selectedPair: pair, pairWindows: [] })
      if (!pair) return
      try {
        const res = await workspace.tradeEmbedWindows({
          trade_ids: [pair.trade_a_id, pair.trade_b_id],
          window_tf: get().windowTf,
          bars_before: get().barsBefore,
          bars_after: get().barsAfter
        })
        set({ pairWindows: res.windows, tab: 'pairs' })
      } catch (e) {
        set({ error: toError(e) })
      }
    }
  }
})
