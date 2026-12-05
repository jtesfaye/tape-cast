import { useEffect, useRef } from 'react'
import { AreaSeries, ColorType, HistogramSeries, createChart, type IChartApi, type IPriceLine, type ISeriesApi, type UTCTimestamp } from 'lightweight-charts'
import { useAppStore } from '../store/useAppStore'
import { useBacktestStore } from '../store/useBacktestStore'
import { chartColors } from '../lib/theme'
import { drawdownSeries } from '../lib/metrics'
import { withOpacity } from '../chart/color'

const EQUITY = '#4f8ff7'
const DRAWDOWN = '#e5534b'

/**
 * Small equity curve (a second lightweight-charts instance, separate from the main chart) with the running
 * drawdown shaded in red along the top of its own scale. fitContent() is fine here: it never touches the main chart.
 */
export function EquityChart() {
  const host = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const eqRef = useRef<ISeriesApi<'Area'> | null>(null)
  const ddRef = useRef<ISeriesApi<'Histogram'> | null>(null)
  const capitalLine = useRef<IPriceLine | null>(null)
  const curve = useBacktestStore((s) => s.result?.equity_curve)
  const capital = useBacktestStore((s) => s.result?.summary.starting_capital)
  const theme = useAppStore((s) => s.theme)

  useEffect(() => {
    const c = chartColors(useAppStore.getState().theme)
    const chart = createChart(host.current!, {
      autoSize: true,
      layout: { fontSize: 10, background: { type: ColorType.Solid, color: c.background }, textColor: c.text, attributionLogo: false },
      grid: { vertLines: { visible: false }, horzLines: { color: c.grid } },
      rightPriceScale: { borderColor: c.border, scaleMargins: { top: 0.08, bottom: 0.3 } },
      timeScale: { borderColor: c.border, timeVisible: false, fixLeftEdge: true, fixRightEdge: true },
      handleScroll: false,
      handleScale: false,
      crosshair: { vertLine: { color: c.crosshair }, horzLine: { visible: false, labelVisible: false } }
    })
    const eq = chart.addSeries(AreaSeries, {
      lineColor: EQUITY,
      topColor: withOpacity(EQUITY, 0.28),
      bottomColor: withOpacity(EQUITY, 0),
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: true,
      priceFormat: { type: 'custom', formatter: (v: number) => `$${Math.round(v).toLocaleString('en-US')}` }
    })
    // drawdown: bars from the 0 line down to the running drawdown, in the lower part of the pane
    const dd = chart.addSeries(HistogramSeries, {
      priceScaleId: 'dd',
      color: withOpacity(DRAWDOWN, 0.35),
      priceLineVisible: false,
      lastValueVisible: false,
      priceFormat: { type: 'custom', formatter: (v: number) => `$${Math.round(v).toLocaleString('en-US')}` }
    })
    chart.priceScale('dd').applyOptions({ scaleMargins: { top: 0.78, bottom: 0.02 }, visible: false })
    chartRef.current = chart
    eqRef.current = eq
    ddRef.current = dd
    return () => {
      chart.remove()
      chartRef.current = eqRef.current = ddRef.current = null
    }
  }, [])

  useEffect(() => {
    const chart = chartRef.current
    if (!chart) return
    const c = chartColors(theme)
    chart.applyOptions({
      layout: { background: { type: ColorType.Solid, color: c.background }, textColor: c.text },
      grid: { horzLines: { color: c.grid } },
      rightPriceScale: { borderColor: c.border },
      timeScale: { borderColor: c.border }
    })
  }, [theme])

  useEffect(() => {
    const eq = eqRef.current
    const dd = ddRef.current
    if (!eq || !dd) return
    const data = (curve ?? []).map((p) => ({ time: p.time as UTCTimestamp, value: p.value }))
    eq.setData(data)
    dd.setData(drawdownSeries(curve ?? []).map((p) => ({ time: p.time as UTCTimestamp, value: p.value })))
    if (capitalLine.current) eq.removePriceLine(capitalLine.current)
    capitalLine.current = null
    if (capital !== undefined) {
      capitalLine.current = eq.createPriceLine({ price: capital, color: withOpacity('#8f98a8', 0.6), lineWidth: 1, lineStyle: 2, axisLabelVisible: false, title: '' })
    }
    chartRef.current?.timeScale().fitContent()
  }, [curve, capital])

  return <div ref={host} className="h-full w-full" data-testid="equity-chart" />
}
