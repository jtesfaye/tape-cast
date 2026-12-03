import type {
  AppSettings,
  BacktestResultPayload,
  DatasetInfo,
  IndicatorOutputPayload,
  OHLCV,
  ParamMap,
  Timeframe,
  Unsubscribe
} from '@shared/types'

/**
 * Portable adapter layer: renderer components must only use this interface,
 * never window.workshopBridge / Electron directly. A web adapter can implement
 * the same interface later.
 */
export interface WorkspaceService {
  loadMarketData(filePath: string, timeframe: Timeframe): Promise<OHLCV[]>
  watchScript(scriptPath: string, onChange: () => void): Unsubscribe
  runIndicator(scriptPath: string, dataPath: string, params: ParamMap): Promise<IndicatorOutputPayload>
  runBacktest(configPath: string): Promise<BacktestResultPayload>
  getSettings(): Promise<AppSettings>
  setSettings(patch: Partial<AppSettings>): Promise<AppSettings>
  getDatasetInfo(path: string): Promise<DatasetInfo>
  pickDataset(): Promise<string | null>
}
