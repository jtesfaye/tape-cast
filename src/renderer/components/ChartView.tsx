import { useEffect, useRef } from 'react'
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp
} from 'lightweight-charts'
import type { OHLCV } from '@shared/types'
import { useAppStore } from '../store/useAppStore'
import { chartColors, type ChartColors } from '../lib/theme'
import { crosshairFormatter, derivePriceFormat, tickFormatter } from '../lib/format'

import { centerTimeOf, nextVisibleRange } from '../lib/viewport'
import { BarIndex } from '../chart/barIndex'
import { buildOverlayModel, legendEntries } from '../chart/overlayModel'
import { ERROR_DIM, OverlayLayers, resizeChartPreservingRange, type ChartLike, type SeriesLike } from '../chart/applyOverlays'
import { setChartHandle, setOverlayStatsSource } from '../chart/chartHandle'
import { styleLookup, useOverlayStore } from '../store/useOverlayStore'
import { useScriptStore } from '../store/useScriptStore'
import { useBacktestStore } from '../store/useBacktestStore'
import { buildTradeItems, TRADE_LAYER_KEY, TRADE_LAYER_LABEL, type TradeRenderOptions } from '../chart/tradeModel'

function volumeData(bars: OHLCV[], c: ChartColors) {
  return bars.map((b) => ({
    time: b.time as UTCTimestamp,
    value: b.volume,
    color: b.close >= b.open ? c.volUp : c.volDown
  }))
}

function applyColors(chart: IChartApi, candles: ISeriesApi<'Candlestick'>, c: ChartColors): void {
  chart.applyOptions({
    layout: { background: { type: ColorType.Solid, color: c.background }, textColor: c.text },
    grid: { vertLines: { color: c.grid }, horzLines: { color: c.grid } },
    rightPriceScale: { borderColor: c.border },
    timeScale: { borderColor: c.border },
    crosshair: {
      vertLine: { color: c.crosshair, labelBackgroundColor: c.border },
      horzLine: { color: c.crosshair, labelBackgroundColor: c.border }
    }
  })
  candles.applyOptions({
    upColor: c.up,
    downColor: c.down,
    borderUpColor: c.up,
    borderDownColor: c.down,
    wickUpColor: c.up,
    wickDownColor: c.down
  })
}

export function ChartView() {
  const host = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const candlesRef = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const volRef = useRef<ISeriesApi<'Histogram'> | null>(null)
  const layersRef = useRef<OverlayLayers | null>(null)
  const shownBars = useRef<OHLCV[]>([])
  const shownEpoch = useRef(-1)

  const theme = useAppStore((s) => s.theme)
  const bars = useAppStore((s) => s.bars)
  const barsTimeframe = useAppStore((s) => s.barsTimeframe)
  const dataSeq = useAppStore((s) => s.dataSeq)
  const output = useScriptStore((s) => s.lastOutput)
  const errored = useScriptStore((s) => s.scriptStatus.kind === 'error')
  const layerStyles = useOverlayStore((s) => s.styles)
  const btResult = useBacktestStore((s) => s.result)
  const btErrored = useBacktestStore((s) => s.status.kind === 'error')
  const selectedId = useBacktestStore((s) => s.selectedId)
  const winColor = useBacktestStore((s) => s.tradeWinColor)
  const lossColor = useBacktestStore((s) => s.tradeLossColor)
  const showBoxes = useBacktestStore((s) => s.showTradeBoxes)

  // create once
  useEffect(() => {
    const colors = chartColors(useAppStore.getState().theme)
    const el = host.current!
    const chart = createChart(el, {
      // Sized by the observer below. autoSize would change the logical range (bar spacing stays, the
      // window of bars does not) when the terminal is dragged or a view switch resizes the pane; we put the range back.
      autoSize: false,
      width: Math.max(el.clientWidth, 1),
      height: Math.max(el.clientHeight, 1),
      layout: { fontSize: 12, attributionLogo: true },
      crosshair: { mode: CrosshairMode.Normal },
      timeScale: { timeVisible: true, secondsVisible: false, rightOffset: 5 },
      rightPriceScale: { scaleMargins: { top: 0.05, bottom: 0.22 } }
    })
    const candles = chart.addSeries(CandlestickSeries, {
      priceFormat: { type: 'price', precision: 2, minMove: 0.25 }
    })
    const vol = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: 'volume',
      lastValueVisible: false,
      priceLineVisible: false
    })
    chart.priceScale('volume').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } })
    applyColors(chart, candles, colors)
    chartRef.current = chart
    candlesRef.current = candles
    volRef.current = vol
    layersRef.current = new OverlayLayers(chart as unknown as ChartLike, candles as unknown as SeriesLike)
    setChartHandle(chart as unknown as ChartLike)
    setOverlayStatsSource(() => layersRef.current?.drawnCounts() ?? { zones: 0, levels: 0, trades: 0, tradeBoxes: 0 })
    let alive = true
    let generation = 0
    const ro = new ResizeObserver(() => {
      if (!alive) return
      if (document.querySelector('[data-testid="chart-layer"]')?.getAttribute('data-view-hidden') === '1') return
      const gen = ++generation
      resizeChartPreservingRange(chart, el.clientWidth, el.clientHeight, undefined, () => alive && gen === generation)
    })
    ro.observe(el)
    return () => {
      alive = false
      generation += 1
      ro.disconnect()
      setChartHandle(null)
      setOverlayStatsSource(null)
      layersRef.current?.dispose()
      layersRef.current = null
      chart.remove()
      chartRef.current = candlesRef.current = volRef.current = null
      shownBars.current = []
      shownEpoch.current = -1
    }
  }, [])

  // theme
  useEffect(() => {
    const chart = chartRef.current
    const candles = candlesRef.current
    if (!chart || !candles) return
    const c = chartColors(theme)
    applyColors(chart, candles, c)
    if (shownBars.current.length) volRef.current?.setData(volumeData(shownBars.current, c))
  }, [theme])

  // new data (dataset load / timeframe / range)
  useEffect(() => {
    const chart = chartRef.current
    const candles = candlesRef.current
    const vol = volRef.current
    if (!chart || !candles || !vol) return
    const ts = chart.timeScale()
    const st = useAppStore.getState()

    chart.applyOptions({
      localization: { timeFormatter: crosshairFormatter(barsTimeframe) },
      timeScale: { tickMarkFormatter: tickFormatter(barsTimeframe), timeVisible: barsTimeframe !== '1D' }
    })

    if (bars.length === 0) {
      layersRef.current?.clearLineData()
      candles.setData([])
      vol.setData([])
      shownBars.current = []
      return
    }

    layersRef.current?.cancelPendingRestore() // this effect decides the viewport now
    const prev = shownBars.current
    const firstLoad = shownEpoch.current !== st.datasetEpoch || prev.length === 0
    const centerTime = firstLoad ? null : centerTimeOf(prev, ts.getVisibleLogicalRange())
    // lines of the old timeframe must not share the time scale with the new candles (see clearLineData)
    layersRef.current?.clearLineData()

    const fmt =
      st.datasetInfo?.kind === 'databento'
        ? { precision: 2, minMove: 0.25 }
        : derivePriceFormat(bars.map((b) => b.close))
    candles.applyOptions({ priceFormat: { type: 'price', ...fmt } })
    candles.setData(
      bars.map((b) => ({
        time: b.time as UTCTimestamp,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close
      }))
    )
    vol.setData(volumeData(bars, chartColors(st.theme)))

    const n = bars.length
    if (firstLoad) ts.fitContent()
    else ts.setVisibleLogicalRange(nextVisibleRange(bars, centerTime))

    shownBars.current = bars
    shownEpoch.current = st.datasetEpoch
    st.reportRendered({
      count: candles.data().length,
      first: bars[0].time,
      last: bars[n - 1].time,
      timeframe: barsTimeframe,
      seq: dataSeq
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataSeq])

  // Indicator overlays: rebuilt for the bars on screen whenever a new output arrives or the bars change, then
  // reconciled in place (series/primitives updated by id, stale ones removed). The viewport is preserved.
  useEffect(() => {
    const layers = layersRef.current
    if (!layers) return
    const st = useAppStore.getState()
    const model = buildOverlayModel(output, new BarIndex(st.bars.map((b) => b.time), st.barsTimeframe))
    useOverlayStore.getState().setLegend(legendEntries(model))
    layers.apply(model, styleLookup(useOverlayStore.getState().styles), useScriptStore.getState().scriptStatus.kind === 'error' ? ERROR_DIM : 1)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [output, dataSeq])

  // Backtest trades: ONE primitive for all trades + entry/exit markers merged into the marker plugin. Re-snapped to the
  // bars on screen whenever a result arrives or the bars change (timeframe switch); the viewport is preserved.
  useEffect(() => {
    const layers = layersRef.current
    if (!layers) return
    const st = useAppStore.getState()
    const bt = useBacktestStore.getState()
    const items = btResult ? buildTradeItems(btResult.trades, new BarIndex(st.bars.map((b) => b.time), st.barsTimeframe)) : []
    useOverlayStore.getState().setTradeLegend(
      items.length > 0
        ? [{ key: TRADE_LAYER_KEY, kind: 'trade', label: TRADE_LAYER_LABEL, color: bt.tradeWinColor, count: items.length }]
        : []
    )
    const opts: TradeRenderOptions = { winColor: bt.tradeWinColor, lossColor: bt.tradeLossColor, showBoxes: bt.showTradeBoxes, selectedId: bt.selectedId }
    layers.setTrades(items, opts, styleLookup(useOverlayStore.getState().styles), bt.status.kind === 'error' ? ERROR_DIM : 1)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [btResult, dataSeq])

  // Selection / colours / box toggle: no data work, no viewport movement.
  useEffect(() => {
    layersRef.current?.setTradeOptions({ winColor, lossColor, showBoxes, selectedId })
  }, [selectedId, winColor, lossColor, showBoxes])

  // Legend toggles / opacity sliders and the error dimming: restyle only, no data work, Python is not involved.
  useEffect(() => {
    layersRef.current?.restyle(styleLookup(layerStyles), errored ? ERROR_DIM : 1, btErrored ? ERROR_DIM : 1)
  }, [layerStyles, errored, btErrored])

  const viewHidden = useAppStore((s) => s.activeView) !== 'chart'
  useEffect(() => {
    if (viewHidden) return
    const el = host.current
    const chart = chartRef.current
    if (!el || !chart) return
    resizeChartPreservingRange(chart, el.clientWidth, el.clientHeight)
  }, [viewHidden])

  return <div ref={host} className="absolute inset-0" data-testid="chart-host" />
}
