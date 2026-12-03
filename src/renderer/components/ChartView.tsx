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

const VISIBLE_BARS = 200

/** Index of the last bar with time <= t (or 0). */
function lastIndexAtOrBefore(bars: OHLCV[], t: number): number {
  let lo = 0
  let hi = bars.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (bars[mid].time <= t) lo = mid
    else hi = mid - 1
  }
  return lo
}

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
  const shownBars = useRef<OHLCV[]>([])
  const shownEpoch = useRef(-1)

  const theme = useAppStore((s) => s.theme)
  const bars = useAppStore((s) => s.bars)
  const barsTimeframe = useAppStore((s) => s.barsTimeframe)
  const dataSeq = useAppStore((s) => s.dataSeq)

  // create once
  useEffect(() => {
    const colors = chartColors(useAppStore.getState().theme)
    const chart = createChart(host.current!, {
      autoSize: true,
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
    return () => {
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
      candles.setData([])
      vol.setData([])
      shownBars.current = []
      return
    }

    const prev = shownBars.current
    const firstLoad = shownEpoch.current !== st.datasetEpoch || prev.length === 0
    let centerTime: number | null = null
    if (!firstLoad) {
      const r = ts.getVisibleLogicalRange()
      if (r) {
        const idx = Math.min(Math.max(Math.round((r.from + r.to) / 2), 0), prev.length - 1)
        centerTime = prev[idx].time
      }
    }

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
    if (firstLoad) {
      ts.fitContent()
    } else if (centerTime !== null && centerTime >= bars[0].time && centerTime <= bars[n - 1].time) {
      const i = lastIndexAtOrBefore(bars, centerTime)
      ts.setVisibleLogicalRange({ from: i - VISIBLE_BARS / 2, to: i + VISIBLE_BARS / 2 })
    } else {
      ts.setVisibleLogicalRange({ from: n - VISIBLE_BARS, to: n + 5 })
    }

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

  return <div ref={host} className="absolute inset-0" />
}
