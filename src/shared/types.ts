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

export interface IndicatorOutputPayload {
  meta: {
    script_name: string
    execution_ms: number
    error: string | null
  }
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

export interface AppSettings {
  theme: 'dark' | 'light'
  datasetPath: string | null
  timeframe: Timeframe
  autoReload: boolean
  drawerOpen: boolean
}

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'dark',
  datasetPath: null,
  timeframe: '1m',
  autoReload: true,
  drawerOpen: true
}

export interface DatasetInfo {
  path: string
  symbol?: string
  barCount: number
  start: number | null
  end: number | null
}
