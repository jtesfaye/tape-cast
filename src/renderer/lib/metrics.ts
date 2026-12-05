import type { BacktestSummary, TimeValue } from '@shared/types'

export type Tone = 'good' | 'bad' | 'neutral'

export interface Card {
  id: string
  label: string
  value: string
  sub?: string
  tone: Tone
}

const num = (v: number, d = 2): string => v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })

export function usd(v: number, signed = false): string {
  const s = `$${num(Math.abs(v))}`
  return v < 0 ? `-${s}` : signed && v > 0 ? `+${s}` : s
}
/** whole dollars (cards stay narrow) */
export function usd0(v: number, signed = false): string {
  const s = `$${Math.abs(Math.round(v)).toLocaleString('en-US')}`
  return v < 0 && Math.round(v) !== 0 ? `-${s}` : signed && v > 0 ? `+${s}` : s
}

export const pct = (v: number, d = 1): string => `${num(v, d)}%`

/** null (no losing trades) reads as infinity when there were winners, as a dash when there were no trades. */
export function formatProfitFactor(pf: number | null, trades: number): string {
  if (pf === null) return trades > 0 ? '∞' : '—'
  return num(pf)
}

/** The five spec cards (Net PnL, Win Rate, Profit Factor, Max Drawdown, Total Trades). */
export function mainCards(s: BacktestSummary): Card[] {
  const t = s.total_trades
  return [
    { id: 'net_pnl', label: 'Net PnL', value: usd0(s.net_pnl, true), sub: s.return_pct !== undefined ? `${pct(s.return_pct)} return` : undefined, tone: s.net_pnl > 0 ? 'good' : s.net_pnl < 0 ? 'bad' : 'neutral' },
    { id: 'win_rate', label: 'Win Rate', value: t > 0 ? pct(s.win_rate * 100) : '—', sub: s.winning_trades !== undefined ? `${s.winning_trades}W / ${s.losing_trades ?? t - s.winning_trades}L` : undefined, tone: t > 0 && s.win_rate >= 0.5 ? 'good' : 'neutral' },
    { id: 'profit_factor', label: 'Profit Factor', value: formatProfitFactor(s.profit_factor, t), tone: s.profit_factor === null ? (t > 0 ? 'good' : 'neutral') : s.profit_factor >= 1 ? 'good' : 'bad' },
    { id: 'max_drawdown', label: 'Max Drawdown', value: usd0(s.max_drawdown), sub: s.max_dd_pct !== undefined ? pct(s.max_dd_pct) : undefined, tone: s.max_drawdown < 0 ? 'bad' : 'neutral' },
    { id: 'total_trades', label: 'Total Trades', value: String(t), tone: 'neutral' }
  ]
}

/** Secondary stats shown as a compact grid under the cards (only those the runner provided). */
export function extraStats(s: BacktestSummary): { label: string; value: string; tone: Tone }[] {
  const out: { label: string; value: string; tone: Tone }[] = []
  const add = (label: string, v: number | null | undefined, fmt: (n: number) => string, tone: Tone = 'neutral') => {
    if (v !== undefined && v !== null) out.push({ label, value: fmt(v), tone })
  }
  add('Avg trade', s.avg_trade, (n) => usd(n, true), (s.avg_trade ?? 0) >= 0 ? 'good' : 'bad')
  add('Avg win', s.avg_win, (n) => usd(n, true), 'good')
  add('Avg loss', s.avg_loss, (n) => usd(n, true), 'bad')
  add('Best', s.best_trade, (n) => usd(n, true), 'good')
  add('Worst', s.worst_trade, (n) => usd(n, true), 'bad')
  add('Sharpe', s.sharpe, (n) => num(n))
  add('Exposure', s.exposure_pct, (n) => pct(n))
  add('Commissions', s.commissions, (n) => usd0(n))
  add('Slippage', s.slippage_cost, (n) => usd0(n))
  return out
}

/** Running drawdown (equity minus its running peak, <= 0) for the equity chart's shading. */
export function drawdownSeries(curve: readonly TimeValue[]): TimeValue[] {
  let peak = -Infinity
  return curve.map((p) => {
    peak = Math.max(peak, p.value)
    return { time: p.time, value: p.value - peak }
  })
}
