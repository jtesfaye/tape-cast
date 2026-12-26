import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { BacktestTrade } from '@shared/types'
import { useAppStore } from '../store/useAppStore'
import { useBacktestStore } from '../store/useBacktestStore'
import { inspectTradeOnChart } from '../chart/jumpToTrade'
import { formatPnlCell, formatTradeTime, ROW_H, rowWindow, scrollToReveal, sortTrades, type SortKey } from '../lib/tradeLog'

const HEADER_H = 22 // sticky header; rows start below it, so the scrollable row viewport is shorter

const COLS: { key: SortKey; label: string; cls: string; title: string }[] = [
  { key: 'id', label: '#', cls: 'w-[52px]', title: 'Trade id (chronological)' },
  { key: 'side', label: 'Side', cls: 'w-[40px]', title: 'LONG / SHORT' },
  { key: 'entry', label: 'Entry (ET)', cls: 'w-[84px]', title: 'Entry time' },
  { key: 'pnl', label: 'P&L $', cls: 'w-[64px] text-right', title: 'Net P&L after commission and slippage' },
  { key: 'bars', label: 'Bars', cls: 'w-[38px] text-right', title: 'Bars held' },
  { key: 'tags', label: 'Tags', cls: 'min-w-0 flex-1 pl-2', title: 'Strategy tags' }
]

const EXIT_LABEL: Record<string, string> = { sl: 'stop loss', tp: 'take profit', signal: 'signal', end: 'end of data', roll: 'contract roll' }

function TradeRow({ t, selected, win, loss, onPick, top }: { t: BacktestTrade; selected: boolean; win: string; loss: string; onPick: () => void; top: number }) {
  const daily = useAppStore((s) => s.barsTimeframe === '1D')
  return (
    <div
      role="row"
      aria-selected={selected}
      data-testid={`trade-row-${t.id}`}
      data-selected={selected ? '1' : undefined}
      onClick={onPick}
      style={{ position: 'absolute', top, height: ROW_H, left: 0, right: 0 }}
      className={`flex cursor-pointer items-center whitespace-nowrap border-l-2 px-2 text-[11px] tabular-nums ${
        selected ? 'border-amber-400 bg-amber-400/15' : 'border-transparent hover:bg-hover'
      }`}
    >
      <span className="w-[52px] text-muted">{t.id}</span>
      <span className={`w-[40px] ${t.side === 'LONG' ? 'text-sky-400' : 'text-orange-400'}`}>{t.side === 'LONG' ? 'LONG' : 'SHORT'}</span>
      <span className="w-[84px] text-muted">{formatTradeTime(t.entry_time, daily)}</span>
      <span className="w-[64px] text-right font-medium" style={{ color: t.pnl > 0 ? win : t.pnl < 0 ? loss : undefined }}>
        {formatPnlCell(t.pnl)}
      </span>
      <span className="w-[38px] text-right text-muted">{t.bars_held ?? ''}</span>
      <span className="min-w-0 flex-1 truncate pl-2 text-muted" title={t.tags.join(', ')}>
        {t.tags.join(' · ')}
      </span>
    </div>
  )
}

/** Selected-trade facts (the chart shows the same trade highlighted). */
function TradeDetail({ t, win, loss }: { t: BacktestTrade; win: string; loss: string }) {
  const px = (v: number | null) => (v === null ? '—' : v.toFixed(2))
  return (
    <div className="shrink-0 border-t border-border px-3 py-1.5 text-[11px] leading-[1.5]" data-testid="trade-detail">
      <div className="flex items-center justify-between">
        <span className="font-medium">
          {t.id} · {t.side} {t.size ? `×${t.size}` : ''}
        </span>
        <span className="font-semibold" style={{ color: t.pnl >= 0 ? win : loss }}>
          {t.pnl >= 0 ? '+' : '-'}${Math.abs(t.pnl).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
        </span>
      </div>
      <div className="text-muted">
        In {px(t.entry_price)} → Out {px(t.exit_price)} · SL {px(t.stop_loss)} · TP {px(t.take_profit)}
        {t.pnl_points !== undefined && <> · {t.pnl_points >= 0 ? '+' : ''}{t.pnl_points.toFixed(2)} pts</>}
      </div>
      <div className="text-muted">
        {t.exit_reason ? `Exit: ${EXIT_LABEL[t.exit_reason] ?? t.exit_reason}` : ''}
        {t.commission !== undefined && <> · fees ${(t.commission + (t.slippage ?? 0)).toFixed(2)}</>}
        {t.tags.length > 0 && <> · {t.tags.join(', ')}</>}
      </div>
    </div>
  )
}

/**
 * Virtualised trade table: fixed row height, only the visible rows (+ overscan) are in the DOM, sticky sortable
 * header. Click or Up/Down selects a trade, highlights it on the chart and scrolls the chart to it (zoom kept).
 */
export function TradeLog() {
  const trades = useBacktestStore((s) => s.result?.trades)
  const sort = useBacktestStore((s) => s.sort)
  const sortBy = useBacktestStore((s) => s.sortBy)
  const selectedId = useBacktestStore((s) => s.selectedId)
  const selectTrade = useBacktestStore((s) => s.selectTrade)
  const win = useBacktestStore((s) => s.tradeWinColor)
  const loss = useBacktestStore((s) => s.tradeLossColor)
  const scroller = useRef<HTMLDivElement>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [viewportH, setViewportH] = useState(220)

  const sorted = useMemo(() => sortTrades(trades ?? [], sort), [trades, sort])
  const rowOf = useMemo(() => new Map(sorted.map((t, i) => [t.id, i])), [sorted])
  const win_ = rowWindow(scrollTop, viewportH - HEADER_H, sorted.length)
  const selected = selectedId ? (trades?.find((t) => t.id === selectedId) ?? null) : null

  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    const ro = new ResizeObserver(() => setViewportH(el.clientHeight))
    ro.observe(el)
    setViewportH(el.clientHeight)
    return () => ro.disconnect()
  }, [])

  // belt and braces: a programmatic scroll whose event was coalesced/dropped must not leave a stale row window
  useLayoutEffect(() => {
    const el = scroller.current
    if (el && Math.abs(el.scrollTop - scrollTop) > ROW_H) setScrollTop(el.scrollTop)
  })

  // keep the selected row in view (Up/Down, or a selection made elsewhere)
  useEffect(() => {
    const el = scroller.current
    const i = selectedId ? rowOf.get(selectedId) : undefined
    if (!el || i === undefined) return
    const next = scrollToReveal(i, el.scrollTop, el.clientHeight - HEADER_H)
    if (next !== el.scrollTop) el.scrollTop = next
  }, [selectedId, rowOf])

  if (!trades) return null
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="trade-log">
      <div className="flex shrink-0 items-center justify-between px-3 pb-1 pt-1.5 text-[10px] uppercase tracking-wide text-muted">
        <span>Trade log ({trades.length.toLocaleString()})</span>
        <span className="normal-case">↑ ↓ to step · click to jump</span>
      </div>
      <div className="relative min-h-0 flex-1 overflow-y-auto border-y border-border" ref={scroller} onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)} data-testid="trade-log-scroll">
        <div className="sticky top-0 z-10 flex h-[22px] shrink-0 items-center border-b border-border bg-panel px-2 pl-[10px] text-[10px] uppercase tracking-wide text-muted" role="row" data-testid="trade-log-header">
          {COLS.map((c) => (
            <button key={c.key} title={c.title} onClick={() => sortBy(c.key)} className={`${c.cls} truncate text-left hover:text-fg ${sort.key === c.key ? 'text-fg' : ''}`} data-testid={`sort-${c.key}`}>
              {c.label}
              {sort.key === c.key ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
            </button>
          ))}
        </div>
        {sorted.length === 0 ? (
          <div className="p-3 text-center text-muted">The strategy made no trades in this window.</div>
        ) : (
          <div style={{ position: 'relative', height: sorted.length * ROW_H }} data-testid="trade-log-rows" data-start={win_.start} data-end={win_.end} data-scrolltop={scrollTop} data-vh={viewportH}>
            {sorted.slice(win_.start, win_.end).map((t, k) => (
              <TradeRow
                key={t.id}
                t={t}
                top={(win_.start + k) * ROW_H}
                selected={t.id === selectedId}
                win={win}
                loss={loss}
                onPick={() => {
                  selectTrade(t.id, false)
                  void inspectTradeOnChart(t)
                }}
              />
            ))}
          </div>
        )}
      </div>
      {selected && <TradeDetail t={selected} win={win} loss={loss} />}
    </div>
  )
}
