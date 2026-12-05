import { describe, expect, it } from 'vitest'
import type { BacktestTrade } from '@shared/types'
import { formatPnlCell, formatTradeTime, moveSelection, nextSort, ROW_H, rowWindow, scrollToReveal, sortTrades } from './tradeLog'

const t = (id: string, over: Partial<BacktestTrade> = {}): BacktestTrade => ({
  id, side: 'LONG', entry_time: 1000, entry_price: 1, exit_time: 2000, exit_price: 2, stop_loss: null, take_profit: null,
  pnl: 0, tags: [], ...over
})
const trades = [
  t('T-001', { pnl: 50, entry_time: 300, tags: ['b'], bars_held: 3 }),
  t('T-002', { pnl: -20, entry_time: 100, side: 'SHORT', tags: ['a'], bars_held: 9 }),
  t('T-003', { pnl: 50, entry_time: 200, bars_held: 1 })
]
const ids = (l: BacktestTrade[]) => l.map((x) => x.id)

describe('sortTrades', () => {
  it('sorts by column and direction; ties fall back to id; input is not mutated', () => {
    expect(ids(sortTrades(trades, { key: 'pnl', dir: 'desc' }))).toEqual(['T-001', 'T-003', 'T-002'])
    expect(ids(sortTrades(trades, { key: 'entry', dir: 'asc' }))).toEqual(['T-002', 'T-003', 'T-001'])
    expect(ids(sortTrades(trades, { key: 'bars', dir: 'desc' }))).toEqual(['T-002', 'T-001', 'T-003'])
    expect(ids(sortTrades(trades, { key: 'side', dir: 'asc' }))).toEqual(['T-001', 'T-003', 'T-002'])
    expect(ids(sortTrades(trades, { key: 'tags', dir: 'asc' }))).toEqual(['T-003', 'T-002', 'T-001'])
    expect(ids(trades)).toEqual(['T-001', 'T-002', 'T-003'])
  })

  it('ids sort numerically (T-1000 after T-999), also as the tie-break', () => {
    const many = [t('T-1000', { pnl: 1 }), t('T-999', { pnl: 1 }), t('T-101', { pnl: 1 }), t('T-010', { pnl: 1 })]
    expect(ids(sortTrades(many, { key: 'id', dir: 'asc' }))).toEqual(['T-010', 'T-101', 'T-999', 'T-1000'])
    expect(ids(sortTrades(many, { key: 'pnl', dir: 'asc' }))).toEqual(['T-010', 'T-101', 'T-999', 'T-1000'])
    expect(ids(sortTrades(many, { key: 'id', dir: 'desc' }))[0]).toBe('T-1000')
  })

  it('header click: same column flips, new column starts ascending (pnl: best first)', () => {
    expect(nextSort({ key: 'id', dir: 'asc' }, 'id')).toEqual({ key: 'id', dir: 'desc' })
    expect(nextSort({ key: 'id', dir: 'asc' }, 'entry')).toEqual({ key: 'entry', dir: 'asc' })
    expect(nextSort({ key: 'id', dir: 'asc' }, 'pnl')).toEqual({ key: 'pnl', dir: 'desc' })
  })
})

describe('virtualisation maths', () => {
  it('renders the visible rows plus overscan, clamped to the list', () => {
    expect(rowWindow(0, 220, 1000, 6)).toEqual({ start: 0, end: 16 })
    expect(rowWindow(ROW_H * 100, 220, 1000, 6)).toEqual({ start: 94, end: 116 })
    expect(rowWindow(ROW_H * 995, 220, 1000, 6)).toEqual({ start: 989, end: 1000 })
    expect(rowWindow(0, 220, 0)).toEqual({ start: 0, end: 0 })
  })

  it('scrollToReveal only scrolls when the row is not fully visible', () => {
    expect(scrollToReveal(5, 0, 220)).toBe(0)
    expect(scrollToReveal(50, 0, 220)).toBe(51 * ROW_H - 220)
    expect(scrollToReveal(2, 10 * ROW_H, 220)).toBe(2 * ROW_H)
  })
})

describe('moveSelection', () => {
  const list = ['a', 'b', 'c']
  it('moves within the displayed order and clamps at the ends', () => {
    expect(moveSelection(list, 'a', 1)).toBe('b')
    expect(moveSelection(list, 'c', 1)).toBe('c')
    expect(moveSelection(list, 'a', -1)).toBe('a')
    expect(moveSelection(list, 'c', -1)).toBe('b')
  })

  it('starts at the first (down) / last (up) row when nothing valid is selected', () => {
    expect(moveSelection(list, null, 1)).toBe('a')
    expect(moveSelection(list, 'zzz', -1)).toBe('c')
    expect(moveSelection([], 'a', 1)).toBeNull()
  })
})

describe('formatting', () => {
  it('formats trade times in New York time and daily bars as dates', () => {
    expect(formatTradeTime(Date.UTC(2024, 2, 12, 18, 35) / 1000)).toBe('03/12 14:35') // EDT
    expect(formatTradeTime(Date.UTC(2024, 2, 12) / 1000, true)).toBe('03/12')
  })

  it('compact signed pnl', () => {
    expect(formatPnlCell(1234.6)).toBe('+1,235')
    expect(formatPnlCell(-56.789)).toBe('-56.79')
    expect(formatPnlCell(0)).toBe('0.00')
  })
})
