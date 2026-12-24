import { useEffect, useRef } from 'react'
import {
  CandlestickSeries,
  ColorType,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp
} from 'lightweight-charts'
import type { TradeWindow } from '@shared/tradeEmbed'
import { useAppStore } from '../../store/useAppStore'
import { chartColors } from '../../lib/theme'
import { fmtNum, fmtUsd } from '../../lib/tradeEmbedFormat'

export function TradeMiniChart({ window: win, title }: { window: TradeWindow; title?: string }) {
  const host = useRef<HTMLDivElement>(null)
  const theme = useAppStore((s) => s.theme)

  useEffect(() => {
    const el = host.current
    if (!el) return
    const colors = chartColors(theme)
    const chart: IChartApi = createChart(el, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: colors.background }, textColor: colors.text, fontSize: 11, attributionLogo: false },
      grid: { vertLines: { color: colors.grid }, horzLines: { color: colors.grid } },
      rightPriceScale: { borderColor: colors.border },
      timeScale: { borderColor: colors.border, timeVisible: true, secondsVisible: false },
      crosshair: { vertLine: { color: colors.crosshair }, horzLine: { color: colors.crosshair } }
    })
    const series: ISeriesApi<'Candlestick'> = chart.addSeries(CandlestickSeries, {
      upColor: colors.up,
      downColor: colors.down,
      borderUpColor: colors.up,
      borderDownColor: colors.down,
      wickUpColor: colors.up,
      wickDownColor: colors.down,
      priceFormat: { type: 'price', precision: 2, minMove: 0.25 }
    })
    const data = win.bars.map((b) => ({
      time: b[0] as UTCTimestamp,
      open: b[1],
      high: b[2],
      low: b[3],
      close: b[4]
    }))
    series.setData(data)
    const markers = []
    if (win.entry_bar_time) {
      markers.push({
        time: win.entry_bar_time as UTCTimestamp,
        position: win.side === 'SHORT' ? ('aboveBar' as const) : ('belowBar' as const),
        color: win.side === 'SHORT' ? '#f97316' : '#38bdf8',
        shape: win.side === 'SHORT' ? ('arrowDown' as const) : ('arrowUp' as const),
        text: 'entry'
      })
    }
    if (win.exit_bar_time) {
      markers.push({
        time: win.exit_bar_time as UTCTimestamp,
        position: 'aboveBar' as const,
        color: win.pnl >= 0 ? '#22c55e' : '#ef4444',
        shape: 'circle' as const,
        text: 'exit'
      })
    }
    if (markers.length) createSeriesMarkers(series, markers)
    if (win.stop_loss !== null) {
      series.createPriceLine({ price: win.stop_loss, color: '#ef4444', lineWidth: 1, lineStyle: 2, title: 'SL' })
    }
    if (win.take_profit !== null) {
      series.createPriceLine({ price: win.take_profit, color: '#22c55e', lineWidth: 1, lineStyle: 2, title: 'TP' })
    }
    chart.timeScale().fitContent()
    return () => {
      chart.remove()
    }
  }, [win, theme])

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded border border-border bg-bg" data-testid={`trade-window-${win.trade_id}`}>
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-2 py-1 text-[11px]">
        <span className="font-medium">{title ?? win.trade_id}</span>
        <span className={win.pnl >= 0 ? 'text-emerald-400' : 'text-red-400'}>
          {win.side} · {fmtUsd(win.pnl)} · R {fmtNum(win.r_multiple)}
        </span>
      </div>
      <div className="grid shrink-0 grid-cols-4 gap-1 px-2 py-1 text-[10px] text-muted">
        <span>MAE {fmtNum(win.mae)}</span>
        <span>MFE {fmtNum(win.mfe)}</span>
        <span>in {fmtNum(win.entry_price)}</span>
        <span>out {fmtNum(win.exit_price)}</span>
      </div>
      <div ref={host} className="min-h-[180px] flex-1" />
    </div>
  )
}
