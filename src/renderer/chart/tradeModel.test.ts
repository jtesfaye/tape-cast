import { describe, expect, it } from 'vitest'
import type { BacktestTrade } from '@shared/types'
import { BarIndex } from './barIndex'
import { buildTradeItems, formatUsd, tradeMarkers, type TradeRenderOptions } from './tradeModel'

const T0 = 1_700_000_100 // multiple of 300 and 900
const trade = (over: Partial<BacktestTrade> = {}): BacktestTrade => ({
  id: 'T-001', side: 'LONG', entry_time: T0 + 300, entry_price: 100, exit_time: T0 + 900, exit_price: 110,
  stop_loss: 95, take_profit: 112, pnl: 190, tags: [], ...over
})
const bars = (n: number, step: number) => Array.from({ length: n }, (_, i) => T0 + i * step)
const opts: TradeRenderOptions = { winColor: '#00ff00', lossColor: '#ff0000', showBoxes: true, selectedId: null }

describe('buildTradeItems', () => {
  it('maps entry/exit to logical bar positions and snapped bar times', () => {
    const [t] = buildTradeItems([trade()], new BarIndex(bars(20, 300), '5m'))
    expect([t.entryPos, t.exitPos]).toEqual([1, 3])
    expect([t.entryTime, t.exitTime]).toEqual([T0 + 300, T0 + 900])
    expect(t.win).toBe(true)
  })

  it('snaps onto coarser bars after a timeframe switch (several trades may share a bar)', () => {
    const idx = new BarIndex(bars(10, 900), '15m')
    const [a, b] = buildTradeItems(
      [trade({ entry_time: T0 + 300, exit_time: T0 + 600 }), trade({ id: 'T-002', entry_time: T0 + 600, exit_time: T0 + 1000 })],
      idx
    )
    expect([a.entryPos, a.exitPos]).toEqual([0, 0])
    expect(a.entryTime).toBe(T0)
    expect([b.entryPos, b.exitPos]).toEqual([0, 1])
    expect(b.exitTime).toBe(T0 + 900)
  })

  it('trades outside the loaded bars keep a position but get no marker time', () => {
    const [t] = buildTradeItems([trade({ entry_time: T0 - 3000, exit_time: T0 + 300 })], new BarIndex(bars(5, 300), '5m'))
    expect(t.entryPos).toBeLessThan(0)
    expect(t.entryTime).toBeNull()
    expect(t.exitTime).toBe(T0 + 300)
  })

  it('no bars -> no items; trades with pnl <= 0 are not wins', () => {
    expect(buildTradeItems([trade()], new BarIndex([], '5m'))).toEqual([])
    const [t] = buildTradeItems([trade({ pnl: 0 })], new BarIndex(bars(5, 300), '5m'))
    expect(t.win).toBe(false)
  })
})

describe('tradeMarkers', () => {
  const items = buildTradeItems(
    [trade(), trade({ id: 'T-002', side: 'SHORT', pnl: -50, entry_time: T0 + 1200, exit_time: T0 + 1500 })],
    new BarIndex(bars(20, 300), '5m')
  )

  it('LONG = arrowUp below the bar, SHORT = arrowDown above; exits are squares in the bar; colours follow P/L', () => {
    const m = tradeMarkers(items, opts, 1)
    expect(m).toHaveLength(4)
    expect(m[0]).toMatchObject({ shape: 'arrowUp', position: 'belowBar', color: '#00ff00', text: '' })
    expect(m[1]).toMatchObject({ shape: 'square', position: 'inBar', color: '#00ff00' })
    expect(m[2]).toMatchObject({ shape: 'arrowDown', position: 'aboveBar', color: '#ff0000' })
  })

  it('labels only the selected trade and scales colour opacity', () => {
    const m = tradeMarkers(items, { ...opts, selectedId: 'T-002' }, 0.5)
    expect(m.filter((x) => x.text).map((x) => x.text)).toEqual(['T-002'])
    expect(m[0].color).toBe('rgba(0, 255, 0, 0.5)')
  })
})

describe('formatUsd', () => {
  it('signs and groups', () => {
    expect(formatUsd(1234.5)).toBe('+$1,234.50')
    expect(formatUsd(-7)).toBe('-$7.00')
    expect(formatUsd(0)).toBe('$0.00')
  })
})
