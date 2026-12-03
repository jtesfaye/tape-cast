import type {
  AppSettings,
  BacktestResultPayload,
  DatasetInfo,
  IndicatorOutputPayload,
  OHLCV,
  ParamMap,
  Timeframe
} from './types'

/** Request/response IPC channels (ipcRenderer.invoke). */
export const IPC = {
  loadMarketData: 'workspace:loadMarketData',
  runIndicator: 'workspace:runIndicator',
  runBacktest: 'workspace:runBacktest',
  getSettings: 'workspace:getSettings',
  setSettings: 'workspace:setSettings',
  getDatasetInfo: 'workspace:getDatasetInfo',
  pickDataset: 'workspace:pickDataset',
  watchScript: 'workspace:watchScript',
  unwatchScript: 'workspace:unwatchScript',
  scriptChanged: 'workspace:scriptChanged'
} as const

/** The minimal API exposed on window.workshopBridge by the preload script. */
export interface WorkshopBridge {
  loadMarketData(filePath: string, timeframe: Timeframe): Promise<OHLCV[]>
  runIndicator(scriptPath: string, dataPath: string, params: ParamMap): Promise<IndicatorOutputPayload>
  runBacktest(configPath: string): Promise<BacktestResultPayload>
  getSettings(): Promise<AppSettings>
  setSettings(patch: Partial<AppSettings>): Promise<AppSettings>
  getDatasetInfo(path: string): Promise<DatasetInfo>
  pickDataset(): Promise<string | null>
  /** Returns a watch id; changes arrive through onScriptChanged. */
  watchScript(scriptPath: string): Promise<string>
  unwatchScript(watchId: string): Promise<void>
  onScriptChanged(cb: (watchId: string) => void): () => void
}
