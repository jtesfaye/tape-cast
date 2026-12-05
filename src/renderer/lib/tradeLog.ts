import type { BacktestTrade } from '@shared/types'
import { DISPLAY_TZ } from './format'

export type SortKey = 'id' | 'side' | 'entry' | 'pnl' | 'bars' | 'tags'
export type SortDir = 'asc' | 'desc'
export interface SortState {
  key: SortKey
  dir: SortDir
}
export const DEFAULT_SORT: SortState = { key: 'id', dir: 'asc' }

/** Fixed row height (px): lets the log render only the visible rows (virtualised) with exact scroll maths. */
export const ROW_H = 22

const cmp = (a: number | string, b: number | string): number => (a < b ? -1 : a > b ? 1 : 0)

/** "T-0012" -> 12 (ids are zero-padded to 3 digits, so T-1000 must still sort after T-999) */
const idNumber = (id: string): number => {
  const m = /(\d+)\D*$/.exec(id)
  return m ? Number(m[1]) : Number.NaN
}
const cmpId = (a: string, b: string): number => {
  const x = idNumber(a)
  const y = idNumber(b)
  return Number.isNaN(x) || Number.isNaN(y) || x === y ? cmp(a, b) : x - y
}

function sortValue(t: BacktestTrade, key: SortKey): number | string {
  switch (key) {
    case 'id':
      return idNumber(t.id)
    case 'side':
      return t.side
    case 'entry':
      return t.entry_time
    case 'pnl':
      return t.pnl
    case 'bars':
      return t.bars_held ?? 0
    case 'tags':
      return t.tags.join(',')
  }
}

/** Stable sort by a column; ties fall back to the trade id (which is chronological: T-001, T-002 ...). */
export function sortTrades(trades: readonly BacktestTrade[], s: SortState): BacktestTrade[] {
  const sign = s.dir === 'asc' ? 1 : -1
  return [...trades].sort((a, b) => sign * cmp(sortValue(a, s.key), sortValue(b, s.key)) || cmpId(a.id, b.id))
}

/** Clicking a header: same column flips the direction, a new column starts ascending (pnl: descending, best first). */
export function nextSort(cur: SortState, key: SortKey): SortState {
  if (cur.key === key) return { key, dir: cur.dir === 'asc' ? 'desc' : 'asc' }
  return { key, dir: key === 'pnl' ? 'desc' : 'asc' }
}

export interface RowWindow {
  /** first row index to render (inclusive) and one past the last (exclusive) */
  start: number
  end: number
}

/** Rows to render for a scroll position: the visible ones plus `overscan` above/below. */
export function rowWindow(scrollTop: number, viewportH: number, count: number, overscan = 6, rowH = ROW_H): RowWindow {
  if (count <= 0) return { start: 0, end: 0 }
  const first = Math.floor(Math.max(0, scrollTop) / rowH)
  const last = Math.ceil((Math.max(0, scrollTop) + Math.max(0, viewportH)) / rowH)
  return { start: Math.max(0, first - overscan), end: Math.min(count, last + overscan) }
}

/** New scrollTop that reveals row `index` (unchanged when it is already fully visible). */
export function scrollToReveal(index: number, scrollTop: number, viewportH: number, rowH = ROW_H): number {
  const top = index * rowH
  const bottom = top + rowH
  if (top < scrollTop) return top
  if (bottom > scrollTop + viewportH) return Math.max(0, bottom - viewportH)
  return scrollTop
}

/** Selection after pressing Up (-1) / Down (+1) in the displayed order; nothing selected starts at the first/last row. */
export function moveSelection(ids: readonly string[], current: string | null, delta: 1 | -1): string | null {
  if (ids.length === 0) return null
  const i = current === null ? -1 : ids.indexOf(current)
  if (i < 0) return delta > 0 ? ids[0] : ids[ids.length - 1]
  return ids[Math.min(ids.length - 1, Math.max(0, i + delta))]
}

const stamp = new Intl.DateTimeFormat('en-US', {
  timeZone: DISPLAY_TZ,
  hourCycle: 'h23',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit'
})
const stampDay = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: '2-digit', day: '2-digit' })

/** "03/12 14:35" in ET (the chart's display zone); daily bars show just the trade date. */
export function formatTradeTime(sec: number, daily = false): string {
  const d = new Date(sec * 1000)
  if (daily) return stampDay.format(d)
  const p = Object.fromEntries(stamp.formatToParts(d).map((x) => [x.type, x.value]))
  return `${p.month}/${p.day} ${p.hour}:${p.minute}`
}

/** Compact signed USD for table cells: +1,234 / -56 (no cents above $1,000). */
export function formatPnlCell(v: number): string {
  const a = Math.abs(v)
  const s = a >= 1000 ? Math.round(a).toLocaleString('en-US') : a.toFixed(2)
  return `${v < 0 ? '-' : v > 0 ? '+' : ''}${s}`
}
