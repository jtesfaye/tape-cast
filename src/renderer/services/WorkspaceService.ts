import type {
  AppSettings,
  BacktestResultPayload,
  DatasetInfo,
  IndicatorOutputPayload,
  LoadOptions,
  LoadProgress,
  MarketData,
  ParamMap,
  PickKind,
  RuntimeFlags,
  Timeframe,
  Unsubscribe,
  WorkshopErrorCode
} from '@shared/types'

/** Error thrown by every WorkspaceService method. */
export class WorkspaceError extends Error {
  constructor(
    public code: WorkshopErrorCode,
    message: string,
    public detail?: string
  ) {
    super(message)
    this.name = 'WorkspaceError'
  }
}

/**
 * Portable adapter layer: renderer components and stores must only use this
 * interface, never window.workshopBridge / Electron directly. A web adapter can
 * implement the same interface later.
 */
export interface WorkspaceService {
  /** Deviation from the original spec signature: also returns load metadata. */
  loadMarketData(source: string, timeframe: Timeframe, options?: LoadOptions): Promise<MarketData>
  watchScript(scriptPath: string, onChange: () => void): Unsubscribe
  runIndicator(scriptPath: string, dataPath: string, params: ParamMap): Promise<IndicatorOutputPayload>
  runBacktest(configPath: string): Promise<BacktestResultPayload>
  getSettings(): Promise<AppSettings>
  setSettings(patch: Partial<AppSettings>): Promise<AppSettings>
  getDatasetInfo(source: string): Promise<DatasetInfo>
  pickDataset(kind: PickKind): Promise<string | null>
  /** Progress of the initial cache build (`PROGRESS x/y`). */
  onLoadProgress(cb: (p: LoadProgress) => void): Unsubscribe
  getRuntimeFlags(): Promise<RuntimeFlags>
  /** Smoke-test hook (WORKSHOP_SMOKE=1); no-op otherwise. */
  reportSmoke(line: string, final?: { ok: boolean }): Promise<void>
}
