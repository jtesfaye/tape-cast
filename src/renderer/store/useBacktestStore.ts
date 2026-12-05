import { create } from 'zustand'
import {
  DEFAULT_MAX_BARS,
  type BacktestConfig,
  type BacktestResultPayload,
  type ParamMap,
  type Timeframe
} from '@shared/types'
import { workspace } from '../services'
import { WorkspaceError } from '../services/WorkspaceService'
import { useAppStore } from './useAppStore'

export type BacktestStatus =
  | { kind: 'idle' }
  | { kind: 'running'; startedAt: number }
  | { kind: 'done'; ms: number }
  | { kind: 'error'; message: string; traceback?: string }

interface BacktestState {
  initialized: boolean
  strategyPath: string | null
  /** overrides of every strategy, by path (persisted as settings.strategyParams) */
  allParams: Record<string, ParamMap>
  status: BacktestStatus
  /** last successful result (kept while a later run fails) */
  result: BacktestResultPayload | null
  /** monotonic id of the last started run; stale responses are dropped */
  runSeq: number

  init: () => Promise<void>
  run: () => Promise<void>
}

/** The chart's window + the active strategy's params as a backtest config (engine defaults supply the NQ economics). */
export function buildBacktestConfig(input: {
  strategyPath: string
  source: string
  timeframe: Timeframe
  start: number | null
  end: number | null
  params?: ParamMap
}): BacktestConfig {
  const cfg: BacktestConfig = {
    strategy: input.strategyPath,
    source: input.source,
    timeframe: input.timeframe,
    max_bars: DEFAULT_MAX_BARS,
    params: input.params ?? {}
  }
  if (input.start !== null) cfg.start = input.start
  if (input.end !== null) cfg.end = input.end
  return cfg
}

function errMessage(e: unknown): string {
  if (e instanceof WorkspaceError) return e.detail ? `${e.message}\n\n${e.detail}` : e.message
  return e instanceof Error ? e.message : String(e)
}

export const useBacktestStore = create<BacktestState>((set, get) => ({
  initialized: false,
  strategyPath: null,
  allParams: {},
  status: { kind: 'idle' },
  result: null,
  runSeq: 0,

  init: async () => {
    if (get().initialized) return
    set({ initialized: true })
    try {
      const s = await workspace.getSettings()
      set({ strategyPath: s.activeStrategyPath, allParams: s.strategyParams ?? {} })
    } catch (e) {
      console.error('backtest init failed', e)
    }
  },

  run: async () => {
    if (get().status.kind === 'running') return
    const app = useAppStore.getState()
    const path = get().strategyPath
    if (!path) {
      set({ status: { kind: 'error', message: 'No strategy selected' } })
      return
    }
    if (!app.meta || app.bars.length === 0 || app.loading) {
      set({ status: { kind: 'error', message: 'Market data is not loaded yet' } })
      return
    }
    const seq = get().runSeq + 1
    const startedAt = Date.now()
    set({ runSeq: seq, status: { kind: 'running', startedAt } })
    const config = buildBacktestConfig({
      strategyPath: path,
      source: app.datasetPath,
      timeframe: app.barsTimeframe,
      start: app.meta.first_time,
      end: app.meta.last_time,
      params: get().allParams[path]
    })
    try {
      const payload = await workspace.runBacktestConfig(config)
      if (get().runSeq !== seq) return
      const err = payload.meta?.error
      if (err) {
        const last = err.split('\n').filter(Boolean).pop() ?? err
        set({ status: { kind: 'error', message: last, traceback: err } })
      } else {
        set({ result: payload, status: { kind: 'done', ms: Date.now() - startedAt } })
      }
    } catch (e) {
      if (get().runSeq !== seq) return
      if (e instanceof WorkspaceError && e.code === 'ABORTED') {
        set({ status: { kind: 'idle' } })
        return
      }
      set({ status: { kind: 'error', message: errMessage(e) } })
    }
  }
}))
