import { create } from 'zustand'
import {
  DEFAULT_MAX_BARS,
  DEFAULT_SETTINGS,
  type BacktestConfig,
  type BacktestResultPayload,
  type ParamMap,
  type ParamSpecInfo,
  type ParamValue,
  type Timeframe,
  type Unsubscribe
} from '@shared/types'
import type { AppliedCustomRange } from '@shared/customRange'
import { workspace } from '../services'
import { WorkspaceError } from '../services/WorkspaceService'
import { jumpToTrade } from '../chart/jumpToTrade'
import { DEFAULT_SORT, moveSelection, nextSort, sortTrades, type SortKey, type SortState } from '../lib/tradeLog'
import { useAppStore } from './useAppStore'
import { useScriptStore } from './useScriptStore'

export type BacktestStatus =
  | { kind: 'idle' }
  | { kind: 'running'; startedAt: number }
  | { kind: 'done'; ms: number }
  /** `traceback` is the full text (a Python traceback for strategy errors, else the runner's message) */
  | { kind: 'error'; message: string; traceback: string }

export type RunReason = 'button' | 'file' | 'params' | 'script'
export type BacktestSubTab = 'results' | 'strategy'

/** save -> re-run delay (a burst of saves / editor temp files collapses into one run) */
export const FILE_DEBOUNCE_MS = 200
export const PARAM_DEBOUNCE_MS = 350

interface BacktestState {
  initialized: boolean
  strategyPath: string | null
  paramsSchema: ParamSpecInfo[]
  /** overrides of the active strategy */
  paramOverrides: ParamMap
  /** overrides of every strategy, by path (persisted as settings.strategyParams) */
  allParams: Record<string, ParamMap>
  status: BacktestStatus
  /** last successful result (kept, dimmed on the chart, while a later run fails) */
  result: BacktestResultPayload | null
  /** the config the last successful result came from (timeframe / window shown in the run info) */
  lastConfig: BacktestConfig | null
  /** Chicago trade dates of the last successful run, when that run used a custom range */
  lastCustomRange: AppliedCustomRange | null
  /** monotonic id of the last started run; stale responses are dropped */
  runSeq: number
  /** bumps when the strategy file changes on disk: the source viewer re-reads */
  strategyRevision: number
  subTab: BacktestSubTab
  selectedId: string | null
  sort: SortState
  tradeWinColor: string
  tradeLossColor: string
  showTradeBoxes: boolean

  init: () => Promise<void>
  dispose: () => void
  run: (reason?: RunReason) => Promise<void>
  selectStrategy: (path: string) => Promise<void>
  pickStrategy: () => Promise<void>
  setParam: (name: string, value: ParamValue) => void
  resetParams: () => void
  setSubTab: (t: BacktestSubTab) => void
  /** select a trade (chart highlight); `jump` also scrolls the chart to it, keeping the zoom */
  selectTrade: (id: string | null, jump?: boolean) => void
  /** Up / Down in the trade log: moves the selection in the displayed (sorted) order */
  moveSelection: (delta: 1 | -1) => void
  sortBy: (key: SortKey) => void
  setTradeColors: (win?: string, loss?: string) => void
  setShowTradeBoxes: (on: boolean) => void
  whenIdle: () => Promise<void>
}

/** The chart's window + the strategy's params as a backtest config (engine defaults supply the NQ economics). */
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

const headline = (text: string): string => text.trim().split('\n').filter(Boolean).pop() ?? text

// ---- module-level run engine: one backtest at a time; saves/param edits during a run queue exactly one more ----
let inFlight: Promise<void> | null = null
let pending: RunReason | null = null
let unwatch: Unsubscribe | null = null
let paramTimer: ReturnType<typeof setTimeout> | null = null
let fileTimer: ReturnType<typeof setTimeout> | null = null

export const useBacktestStore = create<BacktestState>((set, get) => {
  const persist = (patch: Parameters<typeof workspace.setSettings>[0]): void => {
    workspace.setSettings(patch).catch((e) => console.error('setSettings failed', e))
  }
  const autoReload = (): boolean => useScriptStore.getState().autoReload

  async function describe(path: string, clearError = false): Promise<void> {
    try {
      const d = await workspace.describeScript(path)
      if (get().strategyPath !== path) return
      if (d.error) {
        set({ status: { kind: 'error', message: headline(d.error), traceback: d.error } })
        return
      }
      set({ paramsSchema: d.params })
      const names = new Set(d.params.map((p) => p.name))
      const cur = get().paramOverrides
      const kept = Object.fromEntries(Object.entries(cur).filter(([k]) => names.has(k)))
      if (Object.keys(kept).length !== Object.keys(cur).length) {
        set((s) => ({ paramOverrides: kept, allParams: { ...s.allParams, [path]: kept } }))
        persist({ strategyParams: get().allParams })
      }
      if (clearError && get().status.kind === 'error') set({ status: { kind: 'idle' } }) // importable again
    } catch (e) {
      if (get().strategyPath === path) set({ status: { kind: 'error', message: headline(errMessage(e)), traceback: errMessage(e) } })
    }
  }

  function startWatching(path: string): void {
    unwatch?.()
    unwatch = workspace.watchScript(
      path,
      () => {
        set((s) => ({ strategyRevision: s.strategyRevision + 1 })) // the source viewer re-reads the file
        if (!autoReload()) {
          void describe(path, true) // no run will report the schema: keep the params panel in sync
          return
        }
        if (fileTimer) clearTimeout(fileTimer)
        fileTimer = setTimeout(() => {
          fileTimer = null
          void get().run('file')
        }, FILE_DEBOUNCE_MS)
      },
      'strategy'
    )
  }

  async function execute(reason: RunReason): Promise<void> {
    const app = useAppStore.getState()
    const path = get().strategyPath
    if (!path) {
      if (reason === 'button') set({ status: { kind: 'error', message: 'No strategy selected', traceback: 'No strategy selected' } })
      return
    }
    if (!app.meta || app.bars.length === 0 || app.loading) {
      if (reason === 'button') {
        set({ status: { kind: 'error', message: 'Market data is not loaded yet', traceback: 'Market data is not loaded yet' } })
      }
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
      if (get().runSeq !== seq || get().strategyPath !== path) return // superseded (another strategy was selected)
      const meta = payload.meta
      if (meta?.params_schema && (meta.params_schema.length > 0 || !meta.error)) set({ paramsSchema: meta.params_schema })
      const err = meta?.error
      if (err) {
        set({ status: { kind: 'error', message: headline(err), traceback: err } })
        return
      }
      const selected = get().selectedId
      const lastCustomRange: AppliedCustomRange | null =
        app.rangePreset === 'custom' && app.customRange
          ? {
              start: app.customRange.start,
              end: app.customRange.end,
              truncated: Boolean(app.meta?.truncated)
            }
          : null
      set({
        result: payload,
        lastConfig: config,
        lastCustomRange,
        status: { kind: 'done', ms: Date.now() - startedAt },
        selectedId: selected && payload.trades.some((t) => t.id === selected) ? selected : null
      })
      if (reason === 'button') {
        // Tab B opens by itself after a manual run (saves / param edits keep whatever the user is looking at)
        const a = useAppStore.getState()
        a.setDrawerTab('results')
        if (!a.drawerOpen) a.toggleDrawer()
        set({ subTab: 'results' })
      }
    } catch (e) {
      if (get().runSeq !== seq) return
      if (e instanceof WorkspaceError && e.code === 'ABORTED') {
        set({ status: { kind: 'idle' } })
        return
      }
      set({ status: { kind: 'error', message: headline(errMessage(e)), traceback: errMessage(e) } })
    }
  }

  async function runLoop(first: RunReason): Promise<void> {
    let next: RunReason | null = first
    while (next) {
      pending = null
      try {
        await execute(next)
      } catch (e) {
        console.error('backtest failed', e)
        set({ status: { kind: 'error', message: headline(errMessage(e)), traceback: errMessage(e) } })
      }
      next = pending
    }
  }

  return {
    initialized: false,
    strategyPath: null,
    paramsSchema: [],
    paramOverrides: {},
    allParams: {},
    status: { kind: 'idle' },
    result: null,
    lastConfig: null,
    lastCustomRange: null,
    runSeq: 0,
    strategyRevision: 0,
    subTab: 'results',
    selectedId: null,
    sort: DEFAULT_SORT,
    tradeWinColor: DEFAULT_SETTINGS.tradeWinColor,
    tradeLossColor: DEFAULT_SETTINGS.tradeLossColor,
    showTradeBoxes: DEFAULT_SETTINGS.showTradeBoxes,

    init: async () => {
      if (get().initialized) return
      set({ initialized: true })
      try {
        const s = await workspace.getSettings()
        const path = s.activeStrategyPath
        set({
          strategyPath: path,
          allParams: s.strategyParams ?? {},
          paramOverrides: path ? (s.strategyParams?.[path] ?? {}) : {},
          tradeWinColor: s.tradeWinColor ?? DEFAULT_SETTINGS.tradeWinColor,
          tradeLossColor: s.tradeLossColor ?? DEFAULT_SETTINGS.tradeLossColor,
          showTradeBoxes: s.showTradeBoxes ?? DEFAULT_SETTINGS.showTradeBoxes
        })
        if (path) {
          startWatching(path)
          await describe(path)
        }
      } catch (e) {
        console.error('backtest init failed', e)
      }
    },

    dispose: () => {
      unwatch?.()
      unwatch = null
      for (const t of [paramTimer, fileTimer]) if (t) clearTimeout(t)
      paramTimer = fileTimer = null
      pending = null
      set({ initialized: false })
    },

    /** Start a run, or queue ONE more (latest state) when a save / param edit arrives during a run. */
    run: async (reason = 'button') => {
      if (inFlight) {
        if (reason !== 'button') pending = reason // a button press during a run is just ignored
        return
      }
      inFlight = runLoop(reason).finally(() => {
        inFlight = null
      })
      await inFlight
    },

    selectStrategy: async (path) => {
      for (const t of [paramTimer, fileTimer]) if (t) clearTimeout(t)
      paramTimer = fileTimer = null
      set((s) => ({
        strategyPath: path,
        paramOverrides: s.allParams[path] ?? {},
        paramsSchema: [],
        result: null,
        lastConfig: null,
        lastCustomRange: null,
        selectedId: null,
        status: { kind: 'idle' },
        runSeq: s.runSeq + 1, // a result still in flight for the old strategy is dropped
        strategyRevision: s.strategyRevision + 1
      }))
      persist({ activeStrategyPath: path })
      startWatching(path)
      await describe(path)
      void get().run('script')
    },

    pickStrategy: async () => {
      const p = await workspace.pickScript('strategies')
      if (p) await get().selectStrategy(p)
    },

    setParam: (name, value) => {
      const path = get().strategyPath
      if (!path) return
      const overrides = { ...get().paramOverrides, [name]: value }
      set((s) => ({ paramOverrides: overrides, allParams: { ...s.allParams, [path]: overrides } }))
      if (paramTimer) clearTimeout(paramTimer)
      paramTimer = setTimeout(() => {
        paramTimer = null
        persist({ strategyParams: get().allParams })
        if (autoReload()) void get().run('params')
      }, PARAM_DEBOUNCE_MS)
    },

    resetParams: () => {
      const path = get().strategyPath
      if (!path) return
      set((s) => ({ paramOverrides: {}, allParams: { ...s.allParams, [path]: {} } }))
      persist({ strategyParams: get().allParams })
      if (autoReload()) void get().run('params')
    },

    setSubTab: (subTab) => set({ subTab }),

    selectTrade: (id, jump = false) => {
      set({ selectedId: id })
      if (!jump || id === null) return
      const trade = get().result?.trades.find((t) => t.id === id)
      if (trade) void jumpToTrade(trade)
    },

    moveSelection: (delta) => {
      const r = get().result
      if (!r || r.trades.length === 0) return
      const ids = sortTrades(r.trades, get().sort).map((t) => t.id)
      const id = moveSelection(ids, get().selectedId, delta)
      if (id !== null) get().selectTrade(id, true)
    },

    sortBy: (key) => set((s) => ({ sort: nextSort(s.sort, key) })),

    setTradeColors: (win, loss) => {
      const patch = { ...(win ? { tradeWinColor: win } : {}), ...(loss ? { tradeLossColor: loss } : {}) }
      set(patch)
      persist(patch)
    },

    setShowTradeBoxes: (on) => {
      set({ showTradeBoxes: on })
      persist({ showTradeBoxes: on })
    },

    whenIdle: async () => {
      while (inFlight) await inFlight
    }
  }
})
