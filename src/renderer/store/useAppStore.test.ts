import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_DATASET_PATH, DEFAULT_SETTINGS, type DatasetInfo, type LoadMeta } from '@shared/types'

const ws = vi.hoisted(() => ({
  loadMarketData: vi.fn(),
  getDatasetInfo: vi.fn(),
  getSettings: vi.fn(),
  setSettings: vi.fn(),
  pickDataset: vi.fn(),
  onLoadProgress: vi.fn()
}))
vi.mock('../services', () => ({ workspace: ws }))

import { WorkspaceError } from '../services/WorkspaceService'
import { useAppStore } from './useAppStore'

const LAST = 1_800_000_000
const info: DatasetInfo = {
  source: DEFAULT_DATASET_PATH,
  kind: 'databento',
  first_time: 1_600_000_000,
  last_time: LAST,
  bar_count_1m: 10,
  degraded_count: 0,
  degraded_dates: [],
  roll_dates: [],
  available_timeframes: ['1m', '5m', '15m', '1h', '4h', '1D']
}
const meta = (tf: string): LoadMeta => ({
  source: DEFAULT_DATASET_PATH,
  timeframe: tf as LoadMeta['timeframe'],
  start: null,
  end: null,
  bar_count: 1,
  total_bars_available: 1,
  first_time: 1,
  last_time: 2,
  truncated: false,
  cache_hit: true,
  elapsed_ms: 1,
  window_days: 1
})
const bars = [{ time: 1, open: 1, high: 2, low: 0.5, close: 1.5, volume: 3 }]

const initial = useAppStore.getState()

beforeEach(() => {
  vi.clearAllMocks()
  useAppStore.setState({ ...initial, ready: false }, true)
  ws.getSettings.mockResolvedValue({ ...DEFAULT_SETTINGS })
  ws.setSettings.mockResolvedValue({ ...DEFAULT_SETTINGS })
  ws.getDatasetInfo.mockResolvedValue(info)
  ws.onLoadProgress.mockReturnValue(() => undefined)
  ws.loadMarketData.mockImplementation(async (_s: string, tf: string) => ({ meta: meta(tf), bars }))
})

describe('useAppStore', () => {
  it('init restores persisted settings and loads the dataset', async () => {
    ws.getSettings.mockResolvedValue({
      ...DEFAULT_SETTINGS,
      theme: 'light',
      timeframe: '15m',
      rangePreset: '90d',
      drawerOpen: false,
      datasetPath: '/some/file.csv'
    })
    await useAppStore.getState().init()
    const s = useAppStore.getState()
    expect([s.theme, s.timeframe, s.rangePreset, s.drawerOpen, s.datasetPath]).toEqual([
      'light', '15m', '90d', false, '/some/file.csv'
    ])
    expect(ws.loadMarketData).toHaveBeenCalledWith('/some/file.csv', '15m', {
      start: LAST - 90 * 86400,
      maxBars: 300_000
    })
    expect(s.bars).toEqual(bars)
    expect(s.loading).toBe(false)
  })

  it('init with autoLoad:false does not load', async () => {
    await useAppStore.getState().init({ autoLoad: false })
    expect(ws.loadMarketData).not.toHaveBeenCalled()
    expect(useAppStore.getState().ready).toBe(true)
  })

  it('setTimeframe persists and reloads at the new timeframe', async () => {
    await useAppStore.getState().init({ autoLoad: false })
    await useAppStore.getState().setTimeframe('1h')
    expect(ws.setSettings).toHaveBeenCalledWith({ timeframe: '1h' })
    expect(ws.loadMarketData).toHaveBeenLastCalledWith(DEFAULT_DATASET_PATH, '1h', { start: undefined, maxBars: 300_000 })
    const s = useAppStore.getState()
    expect(s.barsTimeframe).toBe('1h')
    expect(s.meta?.timeframe).toBe('1h')
  })

  it('ignores 15s', async () => {
    await useAppStore.getState().setTimeframe('15s')
    expect(ws.setSettings).not.toHaveBeenCalled()
    expect(ws.loadMarketData).not.toHaveBeenCalled()
  })

  it('drawer width persists on commit (not on each drag tick) and the terminal toggle persists', () => {
    useAppStore.getState().setDrawerWidth(500)
    expect(useAppStore.getState().drawerWidth).toBe(500)
    expect(ws.setSettings).not.toHaveBeenCalled()
    useAppStore.getState().setDrawerWidth(500, true)
    expect(ws.setSettings).toHaveBeenLastCalledWith({ drawerWidth: 500 })
    useAppStore.getState().setDrawerWidth(12, true)
    expect(useAppStore.getState().drawerWidth).toBe(280)
    useAppStore.getState().resetDrawerWidth()
    expect(useAppStore.getState().drawerWidth).toBe(384)
    expect(ws.setSettings).toHaveBeenLastCalledWith({ drawerWidth: 384 })
    useAppStore.getState().toggleTerminal()
    expect(useAppStore.getState().terminalOpen).toBe(true)
    expect(ws.setSettings).toHaveBeenLastCalledWith({ terminalOpen: true })
    useAppStore.getState().setTerminalHeight(300, true)
    expect(useAppStore.getState().terminalHeight).toBe(300)
    useAppStore.getState().resetTerminalHeight()
    expect(useAppStore.getState().terminalHeight).toBe(240)
  })

  it('init restores drawer width and the terminal panel', async () => {
    ws.getSettings.mockResolvedValue({ ...DEFAULT_SETTINGS, drawerWidth: 510, terminalOpen: true, terminalHeight: 280 })
    await useAppStore.getState().init({ autoLoad: false })
    const s = useAppStore.getState()
    expect(s.drawerWidth).toBe(510)
    expect(s.terminalOpen).toBe(true)
    expect(s.terminalHeight).toBe(280)
  })

  it('toggleTheme / toggleDrawer persist', () => {
    useAppStore.getState().toggleTheme()
    expect(useAppStore.getState().theme).toBe('light')
    expect(ws.setSettings).toHaveBeenLastCalledWith({ theme: 'light' })
    useAppStore.getState().toggleTheme()
    expect(ws.setSettings).toHaveBeenLastCalledWith({ theme: 'dark' })
    useAppStore.getState().toggleDrawer()
    expect(useAppStore.getState().drawerOpen).toBe(false)
    expect(ws.setSettings).toHaveBeenLastCalledWith({ drawerOpen: false })
  })

  it('range presets: all -> start 0, auto -> default window, 30d/1y relative to last bar', async () => {
    await useAppStore.getState().init({ autoLoad: false })
    const st = useAppStore.getState
    await st().setRangePreset('all')
    expect(ws.loadMarketData).toHaveBeenLastCalledWith(DEFAULT_DATASET_PATH, '5m', { start: 0, maxBars: 300_000 })
    await st().setRangePreset('30d')
    expect(ws.loadMarketData).toHaveBeenLastCalledWith(DEFAULT_DATASET_PATH, '5m', {
      start: LAST - 30 * 86400,
      maxBars: 300_000
    })
    await st().setRangePreset('1y')
    expect(ws.loadMarketData).toHaveBeenLastCalledWith(DEFAULT_DATASET_PATH, '5m', {
      start: LAST - 365 * 86400,
      maxBars: 300_000
    })
    await st().setRangePreset('auto')
    expect(ws.loadMarketData).toHaveBeenLastCalledWith(DEFAULT_DATASET_PATH, '5m', { start: undefined, maxBars: 300_000 })
    expect(ws.setSettings).toHaveBeenCalledWith({ rangePreset: 'all' })
  })

  it('openDataset persists the path, refetches info and bumps the dataset epoch', async () => {
    await useAppStore.getState().init({ autoLoad: false })
    const before = useAppStore.getState().datasetEpoch
    await useAppStore.getState().openDataset('/data/x.parquet')
    expect(ws.setSettings).toHaveBeenCalledWith({ datasetPath: '/data/x.parquet' })
    expect(ws.getDatasetInfo).toHaveBeenCalledWith('/data/x.parquet')
    expect(useAppStore.getState().datasetEpoch).toBe(before + 1)
  })

  it('pickAndOpen opens the chosen path and does nothing on cancel', async () => {
    await useAppStore.getState().init({ autoLoad: false })
    ws.pickDataset.mockResolvedValueOnce(null)
    await useAppStore.getState().pickAndOpen('file')
    expect(ws.loadMarketData).not.toHaveBeenCalled()
    ws.pickDataset.mockResolvedValueOnce('/a/b.csv')
    await useAppStore.getState().pickAndOpen('file')
    expect(ws.pickDataset).toHaveBeenCalledWith('file')
    expect(useAppStore.getState().datasetPath).toBe('/a/b.csv')
  })

  it('surfaces load errors with detail; ABORTED is ignored', async () => {
    await useAppStore.getState().init({ autoLoad: false })
    ws.loadMarketData.mockRejectedValueOnce(new WorkspaceError('SOURCE_NOT_FOUND', 'drive not mounted'))
    await useAppStore.getState().setTimeframe('1m')
    expect(useAppStore.getState().error).toMatchObject({ code: 'SOURCE_NOT_FOUND', message: 'drive not mounted' })
    expect(useAppStore.getState().loading).toBe(false)

    ws.loadMarketData.mockRejectedValueOnce(new WorkspaceError('ABORTED', 'superseded'))
    await useAppStore.getState().setTimeframe('5m')
    expect(useAppStore.getState().error).toBeNull()
  })

  it('a stale (superseded) response does not overwrite a newer one', async () => {
    await useAppStore.getState().init({ autoLoad: false })
    let releaseSlow!: () => void
    ws.loadMarketData.mockImplementationOnce(
      (_s: string, tf: string) =>
        new Promise((res) => {
          releaseSlow = () => res({ meta: meta(tf), bars: [] })
        })
    )
    const slow = useAppStore.getState().setTimeframe('1m')
    await vi.waitFor(() => expect(releaseSlow).toBeTypeOf('function'))
    await useAppStore.getState().setTimeframe('1h')
    releaseSlow()
    await slow
    expect(useAppStore.getState().barsTimeframe).toBe('1h')
    expect(useAppStore.getState().bars).toEqual(bars)
  })
})
