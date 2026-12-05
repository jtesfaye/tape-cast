import type { BacktestTrade } from '@shared/types'
import type { BarIndex } from './barIndex'
import type { MarkerSpec } from './applyOverlays'
import { withOpacity } from './color'

/** Legend / style key of the single "Backtest Trades" layer (eye + opacity live under it). */
export const TRADE_LAYER_LABEL = 'Backtest Trades'
export const TRADE_LAYER_KEY = `trade:${TRADE_LAYER_LABEL}`

/** A trade with its times mapped onto the bars currently on the chart (logical bar-centre positions). */
export interface TradeItem {
  id: string
  side: 'LONG' | 'SHORT'
  /** logical index of the entry / exit bar (bar k is centred on k); may be <0 or >=n outside the loaded bars */
  entryPos: number
  exitPos: number
  /** time of the loaded bar holding the entry / exit, null when outside the loaded bars (no marker then) */
  entryTime: number | null
  exitTime: number | null
  entryPrice: number
  exitPrice: number
  stopLoss: number | null
  takeProfit: number | null
  pnl: number
  win: boolean
}

export interface TradeRenderOptions {
  winColor: string
  lossColor: string
  showBoxes: boolean
  selectedId: string | null
}

/**
 * Snap every trade to the active timeframe. Trades keep their order; entry/exit positions come from
 * `BarIndex.containing`, so a trade made on 5m bars is still placed correctly on 15m/1h/1D bars
 * (several trades may then share a bar).
 */
export function buildTradeItems(trades: readonly BacktestTrade[], index: BarIndex): TradeItem[] {
  if (index.length === 0) return []
  return trades.map((t) => {
    let entryPos = index.containing(t.entry_time)
    let exitPos = index.containing(t.exit_time)
    if (exitPos < entryPos) [entryPos, exitPos] = [exitPos, entryPos]
    return {
      id: t.id,
      side: t.side,
      entryPos,
      exitPos,
      entryTime: index.snap(t.entry_time),
      exitTime: index.snap(t.exit_time),
      entryPrice: t.entry_price,
      exitPrice: t.exit_price,
      stopLoss: t.stop_loss,
      takeProfit: t.take_profit,
      pnl: t.pnl,
      win: t.pnl > 0
    }
  })
}

export const tradeColor = (t: Pick<TradeItem, 'win'>, o: Pick<TradeRenderOptions, 'winColor' | 'lossColor'>): string =>
  t.win ? o.winColor : o.lossColor

export function formatUsd(v: number): string {
  const s = Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return `${v < 0 ? '-' : v > 0 ? '+' : ''}$${s}`
}

/**
 * Entry / exit markers for the series-markers plugin (merged with indicator markers by OverlayLayers: the plugin
 * holds ONE marker set per series). Entry: arrow in the trade direction (LONG arrowUp below the bar, SHORT arrowDown
 * above it); exit: a small square on the bar. Colour = win/loss colour. The selected trade's entry carries its id
 * (P&L and prices are in the trade-log detail; more text on the chart just overlaps the candles).
 */
export function tradeMarkers(items: readonly TradeItem[], o: TradeRenderOptions, opacity: number): MarkerSpec[] {
  const out: MarkerSpec[] = []
  for (const t of items) {
    const color = withOpacity(tradeColor(t, o), opacity)
    const sel = t.id === o.selectedId
    if (t.entryTime !== null) {
      out.push({
        time: t.entryTime,
        position: t.side === 'LONG' ? 'belowBar' : 'aboveBar',
        shape: t.side === 'LONG' ? 'arrowUp' : 'arrowDown',
        color,
        text: sel ? t.id : ''
      })
    }
    if (t.exitTime !== null) {
      out.push({ time: t.exitTime, position: 'inBar', shape: 'square', color, text: '' })
    }
  }
  return out
}
