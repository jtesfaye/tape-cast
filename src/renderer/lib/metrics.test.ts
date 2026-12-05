import { describe, expect, it } from 'vitest'
import type { BacktestSummary } from '@shared/types'
import { drawdownSeries, extraStats, formatProfitFactor, mainCards, usd, usd0 } from './metrics'

const s: BacktestSummary = {
  net_pnl: -21417.42, win_rate: 0.306, profit_factor: 0.9621, max_drawdown: -53718.81, total_trades: 1092,
  return_pct: -42.8, max_dd_pct: 60.1, winning_trades: 334, losing_trades: 758, avg_trade: -19.61, sharpe: 0.59,
  commissions: 4914, slippage_cost: 10920
}

describe('mainCards', () => {
  it('formats the five spec cards with tones', () => {
    const c = Object.fromEntries(mainCards(s).map((x) => [x.id, x]))
    expect(c.net_pnl).toMatchObject({ value: '-$21,417', tone: 'bad', sub: '-42.8% return' })
    expect(c.win_rate).toMatchObject({ value: '30.6%', sub: '334W / 758L', tone: 'neutral' })
    expect(c.profit_factor).toMatchObject({ value: '0.96', tone: 'bad' })
    expect(c.max_drawdown).toMatchObject({ value: '-$53,719', sub: '60.1%', tone: 'bad' })
    expect(c.total_trades.value).toBe('1092')
  })

  it('null profit factor: infinity with winners, dash without trades', () => {
    expect(formatProfitFactor(null, 3)).toBe('∞')
    expect(formatProfitFactor(null, 0)).toBe('—')
    const empty = mainCards({ ...s, profit_factor: null, total_trades: 0, net_pnl: 0, win_rate: 0, max_drawdown: 0, winning_trades: undefined })
    expect(empty.map((c) => c.value)).toEqual(['$0', '—', '—', '$0', '0'])
  })
})

describe('extraStats / money', () => {
  it('lists only the stats the runner provided', () => {
    expect(extraStats(s).map((e) => e.label)).toEqual(['Avg trade', 'Sharpe', 'Commissions', 'Slippage'])
  })

  it('usd helpers', () => {
    expect(usd(1234.5, true)).toBe('+$1,234.50')
    expect(usd(-0.5)).toBe('-$0.50')
    expect(usd0(-0.2)).toBe('$0')
    expect(usd0(2500.6, true)).toBe('+$2,501')
  })
})

describe('drawdownSeries', () => {
  it('is equity minus its running peak (never positive)', () => {
    const dd = drawdownSeries([{ time: 1, value: 100 }, { time: 2, value: 120 }, { time: 3, value: 90 }, { time: 4, value: 125 }])
    expect(dd.map((p) => p.value)).toEqual([0, 0, -30, 0])
    expect(dd.map((p) => p.time)).toEqual([1, 2, 3, 4])
  })
})
