/** Trade Embed contracts shared by main, preload and the renderer. */

export const TRADE_EMBED_SPACES = ['hybrid', 'regime', 'exec', 'inter', 'higher', 'path'] as const
export type TradeEmbedSpace = (typeof TRADE_EMBED_SPACES)[number]

export const TRADE_EMBED_METHODS = ['pca', 'umap'] as const
export type TradeEmbedMethod = (typeof TRADE_EMBED_METHODS)[number]

export const TRADE_EMBED_ENCODERS = ['structural', 'kronos'] as const
export type TradeEmbedEncoder = (typeof TRADE_EMBED_ENCODERS)[number]

export const TRADE_EMBED_POOLINGS = ['mean', 'pyramid', 'recency'] as const
export type TradeEmbedPooling = (typeof TRADE_EMBED_POOLINGS)[number]

export const TRADE_EMBED_WINDOW_TFS = ['1m', '5m', '15m', '1h', '4h', '1D'] as const
export type TradeEmbedWindowTf = (typeof TRADE_EMBED_WINDOW_TFS)[number]

export type TradeEmbedColorBy = 'cluster' | 'pnl' | 'r' | 'side'

/** `[epoch_sec, open, high, low, close, volume]` — same compact bars as the chart loader. */
export type TradeEmbedBar = [number, number, number, number, number, number]

export interface TradeEmbedProgress {
  done: number
  total: number
  stage: string
}

export interface TradeEmbedConvertOptions {
  projectionMethod?: TradeEmbedMethod
  encoder?: TradeEmbedEncoder
  pooling?: TradeEmbedPooling
  timeframe?: string
  instrument?: string
  combo?: string
  partialBars?: boolean
}

export interface TradeEmbedConvertRequest {
  backtest: unknown
  options?: TradeEmbedConvertOptions
}

export interface TradeEmbedRunInfo {
  id: string
  dir: string
  createdAt: number
  tradeCount: number | null
  strategy: string | null
  timeframe: string | null
  label: string
}

export interface TradeEmbedPythonStatus {
  path: string | null
  configured: boolean
  exists: boolean
}

export interface TradeEmbedMeta {
  run_id: string
  trade_count: number
  timeframes: { exec?: string; inter?: string; higher?: string; combo?: string }
  spaces: string[]
  created_at: string | number
}

export interface TradeEmbedReport {
  meta: TradeEmbedMeta
  retrieval: unknown
  clustering: unknown
  confounders: unknown
  dual_space: unknown
  skipped_toxicity: unknown
}

export interface TradeEmbedPoint {
  trade_id: string
  x: number
  y: number
  cluster_id: number
  side: 'LONG' | 'SHORT' | string
  pnl: number
  pnl_points: number
  r_multiple: number | null
  mae: number | null
  mfe: number | null
  entry_time: number
  exit_time: number
  exit_reason: string | null
  tags: string[]
}

export interface TradeEmbedCluster {
  cluster_id: number
  label: string
  count: number
  win_rate: number
  avg_pnl: number
  net_pnl: number
  avg_r: number | null
  centroid: [number, number]
}

export interface TradeEmbedProjection {
  method: TradeEmbedMethod | string
  space: string
  points: TradeEmbedPoint[]
  clusters: TradeEmbedCluster[]
}

export interface TradeWindow {
  trade_id: string
  side: 'LONG' | 'SHORT' | string
  entry_time: number
  exit_time: number
  entry_price: number
  exit_price: number
  stop_loss: number | null
  take_profit: number | null
  pnl: number
  pnl_points: number
  r_multiple: number | null
  mae: number | null
  mfe: number | null
  exit_reason: string | null
  cluster_id: number | null
  tags: string[]
  window_tf: string
  bars: TradeEmbedBar[]
  entry_bar_time: number
  exit_bar_time: number
}

export interface TradeEmbedNeighbor extends TradeWindow {
  rank: number
  similarity: number
  distance: number
}

export interface TradeEmbedNeighbors {
  query: TradeWindow
  neighbors: TradeEmbedNeighbor[]
}

export interface TradeEmbedNeighborQuery {
  trade_id: string
  space?: string
  k?: number
  filters?: Record<string, unknown>
  window_tf?: string
  bars_before?: number
  bars_after?: number
}

export interface TradeEmbedDivergentPair {
  trade_a_id: string
  trade_b_id: string
  pre_entry_similarity: number
  path_similarity: number
  pnl_diff: number
  r_diff: number | null
  summary: string
}

export interface TradeEmbedDivergentPairs {
  pairs: TradeEmbedDivergentPair[]
}

export interface TradeEmbedWindows {
  windows: TradeWindow[]
}

export interface TradeEmbedWindowsQuery {
  trade_ids: string[]
  window_tf?: string
  bars_before?: number
  bars_after?: number
}

export interface TradeEmbedProjectionQuery {
  space?: string
  method?: TradeEmbedMethod | string
}

export interface TradeEmbedDivergentQuery {
  limit?: number
  space?: string
}

const PROGRESS_RE = /^PROGRESS\s+(\d+)\s*\/\s*(\d+)(?:\s+(\S+))?\s*$/

/** Parse a flushed stderr line from `convert-tapecast`. Returns null when the line is not progress. */
export function parseTradeEmbedProgress(line: string): TradeEmbedProgress | null {
  const m = PROGRESS_RE.exec(line.trim())
  if (!m) return null
  return { done: Number(m[1]), total: Number(m[2]), stage: m[3] ?? '' }
}

export function isTradeEmbedSpace(v: unknown): v is TradeEmbedSpace {
  return typeof v === 'string' && (TRADE_EMBED_SPACES as readonly string[]).includes(v)
}

export function isTradeEmbedMethod(v: unknown): v is TradeEmbedMethod {
  return v === 'pca' || v === 'umap'
}
