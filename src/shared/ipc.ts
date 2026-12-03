import type {
  AppSettings,
  CompactBar,
  DatasetInfo,
  LoadMeta,
  LoadOptions,
  LoadProgress,
  PickKind,
  Result,
  RuntimeFlags,
  Timeframe
} from './types'

/** ipcRenderer.invoke channels + events. */
export const IPC = {
  loadMarketData: 'workspace:loadMarketData',
  getDatasetInfo: 'workspace:getDatasetInfo',
  getSettings: 'workspace:getSettings',
  setSettings: 'workspace:setSettings',
  pickDataset: 'workspace:pickDataset',
  getRuntime: 'workspace:getRuntime',
  smokeReport: 'workspace:smokeReport',
  /** main -> renderer event */
  loadProgress: 'workspace:loadProgress'
} as const

export interface RawMarketData {
  meta: LoadMeta
  bars: CompactBar[]
}

export interface SmokeEvent {
  line: string
  /** when set, main takes the screenshot and quits with this result */
  final?: { ok: boolean }
}

/** The minimal API exposed on window.workshopBridge by the preload script. */
export interface WorkshopBridge {
  loadMarketData(source: string, timeframe: Timeframe, options: LoadOptions): Promise<Result<RawMarketData>>
  getDatasetInfo(source: string): Promise<Result<DatasetInfo>>
  getSettings(): Promise<AppSettings>
  setSettings(patch: Partial<AppSettings>): Promise<AppSettings>
  pickDataset(kind: PickKind): Promise<string | null>
  getRuntime(): Promise<RuntimeFlags>
  smokeReport(event: SmokeEvent): Promise<void>
  onLoadProgress(cb: (p: LoadProgress) => void): () => void
}
