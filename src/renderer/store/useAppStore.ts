import { create } from 'zustand'
import type { AfterEditBehavior, AppViewId, PermissionMode } from '@shared/agent'
import { APP_VIEWS, isViewId } from '@shared/agent'
import {
  clampDrawerWidth,
  clampSidebarWidth,
  clampTerminalHeight,
  DRAWER_DEFAULT_WIDTH,
  SIDEBAR_DEFAULT_WIDTH,
  TERMINAL_DEFAULT_HEIGHT
} from '@shared/layout'
import {
  customRangeBoundsError,
  customRangeSyntaxError,
  resolveLoadWindow,
  truncationNotice,
  validateCustomRange
} from '@shared/customRange'
import {
  DEFAULT_MAX_BARS,
  DEFAULT_SETTINGS,
  type AppSettings,
  type CustomRange,
  type DatasetInfo,
  type LoadMeta,
  type LoadProgress,
  type OHLCV,
  type RangePreset,
  type ThemeName,
  type Timeframe,
  type WorkshopErrorInfo
} from '@shared/types'
import { workspace } from '../services'
import { WorkspaceError } from '../services/WorkspaceService'

export type DrawerTab = 'script' | 'results'

/** What the chart reports after it has actually put bars on screen. */
export interface RenderedInfo {
  count: number
  first: number
  last: number
  timeframe: Timeframe
  seq: number
}

interface AppState {
  ready: boolean
  theme: ThemeName
  datasetPath: string
  timeframe: Timeframe
  rangePreset: RangePreset
  customRange: CustomRange | null
  /** Shown in the custom-range picker. A bad range the user just tried, or a saved range this dataset cannot cover. */
  rangeError: string | null
  /** Set when a custom window was longer than the bar cap and the chart kept the most recent bars. */
  rangeNotice: string | null
  drawerOpen: boolean
  drawerWidth: number
  terminalOpen: boolean
  terminalHeight: number
  drawerTab: DrawerTab
  activeView: AppViewId
  sidebarWidth: number
  afterEdit: AfterEditBehavior
  showTurnCost: boolean
  agentPermissionMode: PermissionMode
  agentAllowedTools: string[]
  agentAutoRetry: boolean
  /** Keystrokes to write once the terminal pty exists (login prompt). */
  terminalTypeahead: string | null
  chartBadge: { count: number; error: boolean; tooltip: string }

  datasetInfo: DatasetInfo | null
  bars: OHLCV[]
  meta: LoadMeta | null
  /** timeframe the current `bars` are in */
  barsTimeframe: Timeframe
  /** bumps on every successful load */
  dataSeq: number
  /** bumps when the dataset (not just tf/range) changes: chart does fitContent */
  datasetEpoch: number
  loading: boolean
  progress: LoadProgress | null
  error: WorkshopErrorInfo | null
  rendered: RenderedInfo | null

  init: (opts?: { autoLoad?: boolean }) => Promise<void>
  openDataset: (path: string) => Promise<void>
  pickAndOpen: (kind: 'file' | 'folder') => Promise<void>
  setTimeframe: (tf: Timeframe) => Promise<void>
  setRangePreset: (p: RangePreset) => Promise<void>
  /** Apply a custom Chicago session range. Returns an error message and leaves the chart alone when the dates are invalid. */
  setCustomRange: (range: CustomRange) => Promise<string | null>
  toggleTheme: () => void
  toggleDrawer: () => void
  /** `persistChange` writes settings.json. Drag updates skip it until pointer-up. */
  setDrawerWidth: (width: number, persistChange?: boolean) => void
  resetDrawerWidth: () => void
  toggleTerminal: () => void
  setTerminalHeight: (height: number, persistChange?: boolean) => void
  resetTerminalHeight: () => void
  setDrawerTab: (t: DrawerTab) => void
  reportRendered: (r: RenderedInfo) => void
  setActiveView: (view: AppViewId) => void
  cycleView: (dir: 1 | -1) => void
  setSidebarWidth: (width: number, persistChange?: boolean) => void
  resetSidebarWidth: () => void
  setAfterEdit: (mode: AfterEditBehavior) => void
  setShowTurnCost: (on: boolean) => void
  setAgentPermissionMode: (mode: PermissionMode) => void
  setAgentAllowedTools: (tools: string[]) => void
  setAgentAutoRetry: (on: boolean) => void
  queueTerminalInput: (text: string) => void
  takeTerminalInput: () => string | null
  noteChartRun: (error: boolean, tooltip: string) => void
  clearChartBadge: () => void
}

let reqSeq = 0
let progressOff: (() => void) | null = null

function persist(patch: Partial<AppSettings>): void {
  workspace.setSettings(patch).catch((e) => console.error('setSettings failed', e))
}

function toErrorInfo(e: unknown): WorkshopErrorInfo {
  if (e instanceof WorkspaceError) return { code: e.code, message: e.message, detail: e.detail }
  return { code: 'UNKNOWN', message: e instanceof Error ? e.message : String(e) }
}

export const useAppStore = create<AppState>((set, get) => {
  /** Load bars for the current dataset/timeframe/preset. */
  async function load(newDataset: boolean): Promise<void> {
    const seq = ++reqSeq
    const { datasetPath, timeframe } = get()
    set({ loading: true, error: null, progress: null })
    try {
      let info = get().datasetInfo
      if (!info || info.source !== datasetPath) {
        info = await workspace.getDatasetInfo(datasetPath)
        if (seq !== reqSeq) return
        set({ datasetInfo: info })
      }
      let { rangePreset, customRange } = get()
      let rangeError: string | null = null
      if (rangePreset === 'custom') {
        const problem = validateCustomRange(customRange, info)
        if (problem) {
          if (seq !== reqSeq) return
          rangeError = problem
          rangePreset = 'auto'
          set({ rangePreset: 'auto', rangeError })
          persist({ rangePreset: 'auto' })
        }
      }
      const span = resolveLoadWindow(rangePreset, rangePreset === 'custom' ? customRange : null, info)
      const data = await workspace.loadMarketData(datasetPath, timeframe, {
        start: span.start,
        ...(span.end !== undefined ? { end: span.end } : {}),
        maxBars: DEFAULT_MAX_BARS
      })
      if (seq !== reqSeq) return
      const applied = get().customRange
      const rangeNotice =
        data.meta.truncated && get().rangePreset === 'custom' && applied
          ? truncationNotice(applied.start)
          : null
      set((s) => ({
        bars: data.bars,
        meta: data.meta,
        barsTimeframe: timeframe,
        dataSeq: s.dataSeq + 1,
        datasetEpoch: newDataset ? s.datasetEpoch + 1 : s.datasetEpoch,
        loading: false,
        progress: null,
        rangeNotice,
        rangeError
      }))
    } catch (e) {
      if (seq !== reqSeq) return
      const err = toErrorInfo(e)
      if (err.code === 'ABORTED') return
      set({ loading: false, progress: null, error: err })
    }
  }

  return {
    ready: false,
    theme: DEFAULT_SETTINGS.theme,
    datasetPath: DEFAULT_SETTINGS.datasetPath,
    timeframe: DEFAULT_SETTINGS.timeframe,
    rangePreset: DEFAULT_SETTINGS.rangePreset,
    customRange: DEFAULT_SETTINGS.customRange,
    rangeError: null,
    rangeNotice: null,
    drawerOpen: DEFAULT_SETTINGS.drawerOpen,
    drawerWidth: DEFAULT_SETTINGS.drawerWidth,
    terminalOpen: DEFAULT_SETTINGS.terminalOpen,
    terminalHeight: DEFAULT_SETTINGS.terminalHeight,
    drawerTab: 'script',
    activeView: DEFAULT_SETTINGS.activeView,
    sidebarWidth: DEFAULT_SETTINGS.sidebarWidth,
    afterEdit: DEFAULT_SETTINGS.agentAfterEdit,
    showTurnCost: DEFAULT_SETTINGS.showTurnCost,
    agentPermissionMode: DEFAULT_SETTINGS.agentPermissionMode,
    agentAllowedTools: DEFAULT_SETTINGS.agentAllowedTools,
    agentAutoRetry: DEFAULT_SETTINGS.agentAutoRetry,
    terminalTypeahead: null,
    chartBadge: { count: 0, error: false, tooltip: '' },

    datasetInfo: null,
    bars: [],
    meta: null,
    barsTimeframe: DEFAULT_SETTINGS.timeframe,
    dataSeq: 0,
    datasetEpoch: 0,
    loading: false,
    progress: null,
    error: null,
    rendered: null,

    init: async (opts) => {
      if (get().ready) return
      progressOff?.()
      progressOff = workspace.onLoadProgress((p) => set({ progress: p }))
      const s = await workspace.getSettings()
      set({
        ready: true,
        theme: s.theme,
        datasetPath: s.datasetPath,
        timeframe: s.timeframe,
        rangePreset: s.rangePreset,
        customRange: s.customRange,
        drawerOpen: s.drawerOpen,
        drawerWidth: clampDrawerWidth(s.drawerWidth),
        terminalOpen: Boolean(s.terminalOpen),
        terminalHeight: clampTerminalHeight(s.terminalHeight),
        activeView: isViewId(s.activeView) ? s.activeView : 'chat',
        sidebarWidth: clampSidebarWidth(s.sidebarWidth),
        afterEdit: s.agentAfterEdit,
        showTurnCost: Boolean(s.showTurnCost),
        agentPermissionMode: s.agentPermissionMode,
        agentAllowedTools: s.agentAllowedTools,
        agentAutoRetry: Boolean(s.agentAutoRetry)
      })
      if (opts?.autoLoad !== false) await load(true)
    },

    openDataset: async (path) => {
      set({ datasetPath: path, datasetInfo: null, bars: [], meta: null, rendered: null })
      persist({ datasetPath: path })
      await load(true)
    },

    pickAndOpen: async (kind) => {
      const p = await workspace.pickDataset(kind)
      if (p) await get().openDataset(p)
    },

    setTimeframe: async (tf) => {
      if (tf === '15s') return
      set({ timeframe: tf })
      persist({ timeframe: tf })
      await load(false)
    },

    setRangePreset: async (p) => {
      if (p === 'custom') {
        const range = get().customRange
        if (range) await get().setCustomRange(range)
        return
      }
      set({ rangePreset: p, rangeError: null })
      persist({ rangePreset: p })
      await load(false)
    },

    setCustomRange: async (range) => {
      const datasetPath = get().datasetPath
      const cleaned: CustomRange = { start: range.start.trim(), end: range.end.trim() }
      const syntax = customRangeSyntaxError(cleaned)
      if (syntax) {
        set({ rangeError: syntax })
        return syntax
      }
      let info = get().datasetInfo
      if (!info || info.source !== datasetPath) {
        try {
          info = await workspace.getDatasetInfo(datasetPath)
        } catch (e) {
          const message = toErrorInfo(e).message
          set({ rangeError: message })
          return message
        }
        if (get().datasetPath !== datasetPath) return 'The dataset changed. Choose the range again.'
        set({ datasetInfo: info })
      }
      const bounds = customRangeBoundsError(cleaned, info)
      if (bounds) {
        set({ rangeError: bounds })
        return bounds
      }
      set({ rangePreset: 'custom', customRange: cleaned, rangeError: null })
      persist({ rangePreset: 'custom', customRange: cleaned })
      await load(false)
      return get().rangeError
    },

    toggleTheme: () => {
      const theme: ThemeName = get().theme === 'dark' ? 'light' : 'dark'
      set({ theme })
      persist({ theme })
    },

    toggleDrawer: () => {
      const drawerOpen = !get().drawerOpen
      set({ drawerOpen })
      persist({ drawerOpen })
    },

    setDrawerWidth: (width, persistChange = false) => {
      const drawerWidth = clampDrawerWidth(width)
      set({ drawerWidth })
      if (persistChange) persist({ drawerWidth })
    },

    resetDrawerWidth: () => {
      set({ drawerWidth: DRAWER_DEFAULT_WIDTH })
      persist({ drawerWidth: DRAWER_DEFAULT_WIDTH })
    },

    toggleTerminal: () => {
      const terminalOpen = !get().terminalOpen
      set({ terminalOpen })
      persist({ terminalOpen })
    },

    setTerminalHeight: (height, persistChange = false) => {
      const terminalHeight = clampTerminalHeight(height)
      set({ terminalHeight })
      if (persistChange) persist({ terminalHeight })
    },

    resetTerminalHeight: () => {
      set({ terminalHeight: TERMINAL_DEFAULT_HEIGHT })
      persist({ terminalHeight: TERMINAL_DEFAULT_HEIGHT })
    },

    setDrawerTab: (drawerTab) => set({ drawerTab }),
    reportRendered: (rendered) => set({ rendered }),

    setActiveView: (activeView) => {
      set({ activeView })
      if (activeView === 'chart') set({ chartBadge: { count: 0, error: false, tooltip: '' } })
      persist({ activeView })
    },

    cycleView: (dir) => {
      const current = get().activeView
      const i = APP_VIEWS.indexOf(current)
      const next = APP_VIEWS[(i + dir + APP_VIEWS.length) % APP_VIEWS.length]
      get().setActiveView(next)
    },

    setSidebarWidth: (width, persistChange = false) => {
      const sidebarWidth = clampSidebarWidth(width)
      set({ sidebarWidth })
      if (persistChange) persist({ sidebarWidth })
    },

    resetSidebarWidth: () => {
      set({ sidebarWidth: SIDEBAR_DEFAULT_WIDTH })
      persist({ sidebarWidth: SIDEBAR_DEFAULT_WIDTH })
    },

    setAfterEdit: (afterEdit) => {
      set({ afterEdit })
      persist({ agentAfterEdit: afterEdit })
    },

    setShowTurnCost: (showTurnCost) => {
      set({ showTurnCost })
      persist({ showTurnCost })
    },

    setAgentPermissionMode: (agentPermissionMode) => {
      set({ agentPermissionMode })
      persist({ agentPermissionMode })
    },

    setAgentAllowedTools: (agentAllowedTools) => {
      set({ agentAllowedTools })
      persist({ agentAllowedTools })
    },

    setAgentAutoRetry: (agentAutoRetry) => {
      set({ agentAutoRetry })
      persist({ agentAutoRetry })
    },

    queueTerminalInput: (terminalTypeahead) => set({ terminalTypeahead }),

    takeTerminalInput: () => {
      const text = get().terminalTypeahead
      if (text) set({ terminalTypeahead: null })
      return text
    },

    noteChartRun: (error, tooltip) => {
      if (get().activeView === 'chart' || get().afterEdit === 'stay') return
      set((s) => ({
        chartBadge: { count: s.chartBadge.count + 1, error, tooltip }
      }))
    },

    clearChartBadge: () => set({ chartBadge: { count: 0, error: false, tooltip: '' } })
  }
})
