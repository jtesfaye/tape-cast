import { create } from 'zustand'
import {
  DEFAULT_MAX_BARS,
  DEFAULT_SETTINGS,
  type AppSettings,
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

const PRESET_DAYS: Record<Exclude<RangePreset, 'auto' | 'all'>, number> = {
  '30d': 30,
  '90d': 90,
  '1y': 365
}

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
  drawerOpen: boolean
  drawerTab: DrawerTab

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
  toggleTheme: () => void
  toggleDrawer: () => void
  setDrawerTab: (t: DrawerTab) => void
  reportRendered: (r: RenderedInfo) => void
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
    const { datasetPath, timeframe, rangePreset } = get()
    set({ loading: true, error: null, progress: null })
    try {
      let info = get().datasetInfo
      if (!info || info.source !== datasetPath) {
        info = await workspace.getDatasetInfo(datasetPath)
        if (seq !== reqSeq) return
        set({ datasetInfo: info })
      }
      let start: number | undefined
      if (rangePreset === 'all') start = 0
      else if (rangePreset !== 'auto' && info.last_time !== null) {
        start = info.last_time - PRESET_DAYS[rangePreset] * 86400
      }
      const data = await workspace.loadMarketData(datasetPath, timeframe, { start, maxBars: DEFAULT_MAX_BARS })
      if (seq !== reqSeq) return
      set((s) => ({
        bars: data.bars,
        meta: data.meta,
        barsTimeframe: timeframe,
        dataSeq: s.dataSeq + 1,
        datasetEpoch: newDataset ? s.datasetEpoch + 1 : s.datasetEpoch,
        loading: false,
        progress: null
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
    drawerOpen: DEFAULT_SETTINGS.drawerOpen,
    drawerTab: 'script',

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
        drawerOpen: s.drawerOpen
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
      set({ rangePreset: p })
      persist({ rangePreset: p })
      await load(false)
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

    setDrawerTab: (drawerTab) => set({ drawerTab }),
    reportRendered: (rendered) => set({ rendered })
  }
})
