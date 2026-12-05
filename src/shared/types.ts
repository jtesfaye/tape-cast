// Types shared by main, preload and renderer. Matches docs/SPEC.md section 4.

export interface OHLCV {
  /** Unix seconds (UTC) */
  time: number
  open: number
  high: number
  low: number
  close: number
  volume: number
}

export type Timeframe = '15s' | '1m' | '5m' | '15m' | '1h' | '4h' | '1D'

export const TIMEFRAMES: readonly Timeframe[] = ['15s', '1m', '5m', '15m', '1h', '4h', '1D']

export type Unsubscribe = () => void

// ---- 4.1 indicator_output.json ----

export interface TimeValue {
  time: number
  value: number
}

export interface LineOverlay {
  id: string
  name: string
  color: string
  lineWidth: number
  pane: string
  data: TimeValue[]
  /** optional extension (not in spec 4.1); only present when the script sets it */
  lineStyle?: 'solid' | 'dashed' | 'dotted'
}

export interface ZoneOverlay {
  id: string
  label: string
  startTime: number
  endTime: number
  topPrice: number
  bottomPrice: number
  fillColor: string
  borderColor: string
}

export interface HorizontalLevelOverlay {
  id: string
  label: string
  price: number
  startTime: number
  /** null = extend to right edge of the viewport */
  endTime: number | null
  color: string
  lineStyle: 'solid' | 'dashed' | 'dotted'
}

export interface MarkerOverlay {
  time: number
  position: 'aboveBar' | 'belowBar' | 'inBar'
  shape: 'arrowUp' | 'arrowDown' | 'circle' | 'square'
  color: string
  text: string
}

/** `meta` of indicator_output.json: the three spec 4.1 fields plus runner extras. */
export interface IndicatorMeta {
  script_name: string
  execution_ms: number
  /** full traceback when the script failed, else null */
  error: string | null
  // runner extras (always written by workshop.cli, optional for hand-written payloads)
  load_ms?: number
  total_ms?: number
  bar_count?: number
  timeframe?: Timeframe
  /** effective parameter values used for this run */
  params?: ParamMap
  /** the script's PARAMS schema (empty when the script could not be imported) */
  params_schema?: ParamSpecInfo[]
}

export interface IndicatorOutputPayload {
  meta: IndicatorMeta
  overlays: {
    lines: LineOverlay[]
    zones: ZoneOverlay[]
    horizontal_levels: HorizontalLevelOverlay[]
    markers: MarkerOverlay[]
  }
}

// ---- 4.2 backtest_output.json ----

export interface BacktestTrade {
  id: string
  side: 'LONG' | 'SHORT'
  entry_time: number
  entry_price: number
  exit_time: number
  exit_price: number
  stop_loss: number
  take_profit: number
  pnl: number
  tags: string[]
}

export interface BacktestResultPayload {
  summary: {
    net_pnl: number
    win_rate: number
    profit_factor: number
    max_drawdown: number
    total_trades: number
  }
  equity_curve: TimeValue[]
  trades: BacktestTrade[]
}

// ---- app-level ----

export type ParamValue = number | string | boolean
export type ParamMap = Record<string, ParamValue>

/** One entry of a script's PARAMS as reported by `indicator describe`. */
export interface ParamSpecInfo {
  name: string
  default: ParamValue
  type: 'int' | 'float' | 'bool' | 'str' | 'choice'
  min: number | null
  max: number | null
  step: number | null
  choices: (string | number)[] | null
  label: string
}

export interface ScriptDescription {
  script_name: string
  params: ParamSpecInfo[]
  /** traceback if the script could not be imported / PARAMS is invalid */
  error: string | null
}

/** Which bars the indicator must run on: the same ones the chart shows. */
export interface IndicatorWindow {
  timeframe: Timeframe
  /** epoch seconds, inclusive (the loaded chart data's first bar) */
  start?: number
  /** epoch seconds, inclusive (the loaded chart data's last bar) */
  end?: number
  maxBars?: number
}

export interface RunIndicatorRequest extends IndicatorWindow {
  scriptPath: string
  /** dataset (file or Databento dir) */
  source: string
  params: ParamMap
}

/** Emitted by main when the watched script file changes on disk. */
export interface ScriptChangeEvent {
  scriptPath: string
  /** per-watcher counter */
  seq: number
  /** main-process monotonic clock (performance.now) at detection */
  detectedAt: number
  /** file modification time (ms since epoch) = when the editor saved */
  mtimeMs: number
  /** Date.now() at detection minus mtimeMs: save -> detected, measured in main */
  detectLatencyMs: number
}

/** An indicator script offered by the picker (indicators/*.py of the repo). */
export interface ScriptEntry {
  path: string
  name: string
}

export type ThemeName = 'dark' | 'light'
/** 'auto' = the loader's default window for the timeframe. */
export type RangePreset = 'auto' | '30d' | '90d' | '1y' | 'all'

export const DEFAULT_DATASET_PATH =
  '/Volumes/My Passport/HistoricalData/NQ-5-Year_data-per-day/GLBX-20261202-SXPDMNKRXE'
export const DEFAULT_DATASET_LABEL = 'NQ continuous (Databento 1m)'
export const DEFAULT_MAX_BARS = 300_000

export interface AppSettings {
  theme: ThemeName
  datasetPath: string
  timeframe: Timeframe
  rangePreset: RangePreset
  autoReload: boolean
  drawerOpen: boolean
  /** Python interpreter; null = <repo>/.venv/bin/python */
  pythonPath: string | null
  /** active indicator script (default: <repo>/indicators/ema.py, filled in by main) */
  activeScriptPath: string | null
  /** parameter overrides, per script path */
  scriptParams: Record<string, ParamMap>
  /** a single indicator run is killed (worker restarted) after this many seconds */
  indicatorTimeoutSec: number
}

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'dark',
  datasetPath: DEFAULT_DATASET_PATH,
  timeframe: '5m',
  rangePreset: 'auto',
  autoReload: true,
  drawerOpen: true,
  pythonPath: null,
  activeScriptPath: null,
  scriptParams: {},
  indicatorTimeoutSec: 30
}

/** Mirrors `python -m workshop.cli info` output. */
export interface DatasetInfo {
  source: string
  kind: 'databento' | 'file'
  first_time: number | null
  last_time: number | null
  bar_count_1m: number
  degraded_count: number
  degraded_dates: string[]
  roll_dates: [string, string, string][]
  available_timeframes: Timeframe[]
}

export interface LoadOptions {
  /** epoch seconds, inclusive; omit for the loader's default window; 0 = all */
  start?: number
  end?: number
  maxBars?: number
}

/** Mirrors the `meta` object written by `python -m workshop.cli load`. */
export interface LoadMeta {
  source: string
  timeframe: Timeframe
  start: number | null
  end: number | null
  bar_count: number
  total_bars_available: number
  first_time: number | null
  last_time: number | null
  truncated: boolean
  cache_hit: boolean
  elapsed_ms: number
  window_days: number
}

export interface MarketData {
  meta: LoadMeta
  bars: OHLCV[]
}

/** [time, open, high, low, close, volume] as written by the Python CLI. */
export type CompactBar = [number, number, number, number, number, number]

export interface LoadProgress {
  done: number
  total: number
}

export type WorkshopErrorCode =
  | 'SOURCE_NOT_FOUND'
  | 'PYTHON_FAILED'
  | 'SPAWN_FAILED'
  | 'ABORTED'
  | 'BAD_OUTPUT'
  | 'NOT_IMPLEMENTED'
  | 'SCRIPT_NOT_FOUND'
  | 'UNKNOWN'

export interface WorkshopErrorInfo {
  code: WorkshopErrorCode
  message: string
  /** stderr tail / traceback */
  detail?: string
}

export type Result<T> = { ok: true; data: T } | { ok: false; error: WorkshopErrorInfo }

export type PickKind = 'file' | 'folder'

export type SmokePass = 'main' | 'indicators' | 'persist-set' | 'persist-check'

export interface RuntimeFlags {
  smoke: boolean
  /** which smoke pass is running (null when not in smoke mode) */
  smokePass: SmokePass | null
  /** smoke mode only: temp copies of ema.py / fvg.py that main rewrites ("saves") for the perf measurement */
  smokeScripts?: { ema: string; fvg: string; rsi: string; sessions: string; demo: string } | null
}
