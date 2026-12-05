import type { BacktestTrade } from '@shared/types'
import { BarIndex } from './barIndex'
import { getChartHandle } from './chartHandle'
import { useAppStore } from '../store/useAppStore'
import { animateToRange, centeredRange } from '../lib/tradeJump'

/**
 * Smoothly scroll the main chart so the trade (entry..exit) is centred, KEEPING the zoom: the visible bar count is
 * unchanged, only the position shifts. Resolves when the animation has finished (or was superseded).
 */
export async function jumpToTrade(trade: BacktestTrade, ms = 280): Promise<void> {
  const chart = getChartHandle()
  const app = useAppStore.getState()
  if (!chart || app.bars.length === 0) return
  const ts = chart.timeScale()
  const current = ts.getVisibleLogicalRange()
  if (!current) return
  const index = new BarIndex(app.bars.map((b) => b.time), app.barsTimeframe)
  const target = centeredRange(current, index.containing(trade.entry_time), index.containing(trade.exit_time))
  await animateToRange(ts, target, ms)
}
