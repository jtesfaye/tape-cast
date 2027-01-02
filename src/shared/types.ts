// Types shared by main, preload and renderer. Matches docs/SPEC.md section 4.

import type { AfterEditBehavior, AppViewId, PermissionMode } from './agent'
import { DEFAULT_ALLOWED_TOOLS } from './agent'
import { DRAWER_DEFAULT_WIDTH, SIDEBAR_DEFAULT_WIDTH, TERMINAL_DEFAULT_HEIGHT } from './layout'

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

export type TradeExitReason = 'sl' | 'tp' | 'signal' | 'end' | 'roll'

export interface BacktestTrade {
  id: string
  side: 'LONG' | 'SHORT'
  /** UTC epoch seconds of the entry / exit BAR of the active timeframe (aligned with the chart) */
  entry_time: number
  /** fill prices, slippage included */
  entry_price: number
  exit_time: number
  exit_price: number
  stop_loss: number | null
  take_profit: number | null
  /** net USD (after commission and slippage) */
  pnl: number
  tags: string[]
  // ---- extras written by workshop.cli (optional for hand-written payloads) ----
  size?: number
  pnl_points?: number
  gross_pnl?: number
  commission?: number
  slippage?: number
  bars_held?: number
  exit_reason?: TradeExitReason
}

/** SPEC 4.2 summary (USD) plus the extras the runner adds. */
export interface BacktestSummary {
  net_pnl: number
  win_rate: number
  /** gross win / gross loss; null when there are no losing trades */
  profit_factor: number | null
  /** USD, <= 0, from the mark-to-market equity */
  max_drawdown: number
  total_trades: number
  starting_capital?: number
  ending_equity?: number
  return_pct?: number
  max_dd_pct?: number
  gross_profit?: number
  gross_loss?: number
  avg_trade?: number
  avg_win?: number
  avg_loss?: number
  expectancy?: number
  best_trade?: number
  worst_trade?: number
  winning_trades?: number
  losing_trades?: number
  commissions?: number
  slippage_cost?: number
  sharpe?: number | null
  exposure_pct?: number
  avg_bars_held?: number
  start_time?: number | null
  end_time?: number | null
  bars?: number
}

export interface BacktestMeta {
  strategy: string | null
  script_name: string
  /** full traceback when the strategy failed, else null */
  error: string | null
  timeframe?: Timeframe
  bar_count?: number
  params?: ParamMap
  params_schema?: ParamSpecInfo[]
  load_ms?: number
  run_ms?: number
  total_ms?: number
  assumptions?: Record<string, unknown>
  notes?: string[]
  warnings?: string[]
  /** positions force-closed before a contract roll */
  roll_closes?: number
}

export interface BacktestResultPayload {
  summary: BacktestSummary
  /** UTC seconds aligned to bar times; downsampled to <= 5000 points (extremes kept) */
  equity_curve: TimeValue[]
  trades: BacktestTrade[]
  meta?: BacktestMeta
}

/** What the host needs to run a backtest: a config file on disk (spec: runBacktest(configPath)) or a config object. */
export type RunBacktestRequest = { configPath: string } | { config: BacktestConfig }

/**
 * Backtest config (the JSON `workshop.cli backtest run --config` reads). Economics default to NQ:
 * $50,000 capital, 1 contract, $4.50 per contract round turn, 1 tick (0.25 pt) slippage per side, $20/point.
 */
export interface BacktestConfig {
  strategy: string
  source: string
  timeframe: Timeframe
  /** epoch seconds, inclusive; same window as the chart */
  start?: number
  end?: number
  max_bars?: number
  params?: ParamMap
  capital?: number
  contracts?: number
  commission_per_contract?: number
  slippage_ticks?: number
  tick_size?: number
  point_value?: number
  force_close_on_roll?: boolean
  /** epoch seconds of contract rolls; default: the dataset's roll info */
  roll_times?: number[]
  hedging?: boolean
  exclusive_orders?: boolean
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
/**
 * 'auto' = the loader's default window for the timeframe.
 * 'custom' = the CME session dates in `customRange` (America/Chicago).
 */
export type RangePreset = 'auto' | '30d' | '90d' | '1y' | 'all' | 'custom'

/**
 * Inclusive CME trade dates (`YYYY-MM-DD`) in America/Chicago.
 * Each date is the session from 17:00 Chicago the previous evening through 16:00 Chicago.
 */
export interface CustomRange {
  start: string
  end: string
}

export const DEFAULT_DATASET_PATH =
  '/Volumes/My Passport/HistoricalData/NQ-5-Year_data-per-day/GLBX-20261202-SXPDMNKRXE'
export const DEFAULT_DATASET_LABEL = 'NQ continuous (Databento 1m)'
export const DEFAULT_MAX_BARS = 300_000

export interface AppSettings {
  theme: ThemeName
  datasetPath: string
  timeframe: Timeframe
  rangePreset: RangePreset
  /** Last applied custom range. Kept when a preset is selected so Custom can be reopened. */
  customRange: CustomRange | null
  autoReload: boolean
  /** Chart-tab indicator sidebar open. Reuses the pre-tabs drawer flag so saved layouts carry over. */
  drawerOpen: boolean
  /** Python interpreter; null = the repo venv (bin/python or Scripts/python.exe). */
  pythonPath: string | null
  /**
   * Interpreter for the separate `trade-embed` virtualenv. Null until the user
   * sets or browses to it; tape-cast's own `.venv` is never used as a fallback.
   */
  tradeEmbedPythonPath: string | null
  /** active indicator script (default: <repo>/indicators/ema.py, filled in by main) */
  activeScriptPath: string | null
  /** parameter overrides, per script path */
  scriptParams: Record<string, ParamMap>
  /** a single indicator run is killed (worker restarted) after this many seconds */
  indicatorTimeoutSec: number
  /** a backtest is killed (worker restarted) after this many seconds */
  backtestTimeoutSec: number
  /** active strategy script (default: <repo>/strategies/ema_cross.py, filled in by main) */
  activeStrategyPath: string | null
  /** strategy parameter overrides, per strategy path */
  strategyParams: Record<string, ParamMap>
  /** trade overlay colors (theme settings): winning / losing trades */
  tradeWinColor: string
  tradeLossColor: string
  /** draw SL/TP risk-reward boxes on the chart */
  showTradeBoxes: boolean
  /** Chart-tab indicator sidebar width in pixels (drag the divider; double-click resets) */
  drawerWidth: number
  /** integrated terminal panel */
  terminalOpen: boolean
  /** terminal panel height in pixels */
  terminalHeight: number
  /** Last top-level view. Default is Chat (Phase 4 decision D1). */
  activeView: AppViewId
  /** Chat session sidebar width in pixels. */
  sidebarWidth: number
  /** Ask before tool use outside the allow-list (D8). Auto-edit still asks for shell. */
  agentPermissionMode: PermissionMode
  agentAllowedTools: string[]
  /** What to do after an agent edit re-runs a script while Chat is showing. */
  agentAfterEdit: AfterEditBehavior
  /** Show duration and cost on a turn. Off: this app uses a subscription, not metered billing. */
  showTurnCost: boolean
  /** Resend the preserved draft when the usage window resets. Off by default. */
  agentAutoRetry: boolean
}

export const DEFAULT_TRADE_WIN_COLOR = '#22c55e'
export const DEFAULT_TRADE_LOSS_COLOR = '#ef4444'

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'dark',
  datasetPath: DEFAULT_DATASET_PATH,
  timeframe: '5m',
  rangePreset: 'auto',
  customRange: null,
  autoReload: true,
  drawerOpen: true,
  pythonPath: null,
  tradeEmbedPythonPath: null,
  activeScriptPath: null,
  scriptParams: {},
  indicatorTimeoutSec: 30,
  backtestTimeoutSec: 120,
  activeStrategyPath: null,
  strategyParams: {},
  tradeWinColor: DEFAULT_TRADE_WIN_COLOR,
  tradeLossColor: DEFAULT_TRADE_LOSS_COLOR,
  showTradeBoxes: true,
  drawerWidth: DRAWER_DEFAULT_WIDTH,
  terminalOpen: false,
  terminalHeight: TERMINAL_DEFAULT_HEIGHT,
  activeView: 'chat',
  sidebarWidth: SIDEBAR_DEFAULT_WIDTH,
  agentPermissionMode: 'ask',
  agentAllowedTools: [...DEFAULT_ALLOWED_TOOLS],
  agentAfterEdit: 'badge',
  showTurnCost: false,
  agentAutoRetry: false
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

export type SmokePass =
  | 'main'
  | 'indicators'
  | 'backtest'
  | 'persist-set'
  | 'persist-check'
  | 'terminal'
  | 'chat'
  | 'chat-persist'

export interface RuntimeFlags {
  smoke: boolean
  /** which smoke pass is running (null when not in smoke mode) */
  smokePass: SmokePass | null
  /** smoke mode only: temp copies of ema.py / fvg.py that main rewrites ("saves") for the perf measurement */
  smokeScripts?: { ema: string; fvg: string; rsi: string; sessions: string; demo: string; strategy: string } | null
}
