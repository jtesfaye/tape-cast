import { describe, expect, it, vi } from 'vitest'
import { TRADE_LAYER_KEY, type TradeItem, type TradeRenderOptions } from './tradeModel'
import type { Group, LevelItem, LineLayer, OverlayModel, ZoneItem, MarkerItem } from './overlayModel'
import {
  ERROR_DIM, OverlayLayers, preserveViewport, resizeChartPreservingRange, SUB_STRETCH, MAIN_STRETCH,
  type ChartLike, type MarkerSpec, type RangeLike, type SeriesLike, type StyleLookup
} from './applyOverlays'

// ---------------------------------------------------------------- fake chart
class FakePane {
  stretch: number | null = null
  constructor(private owner: { panes: FakePane[] }) {}
  paneIndex() {
    return this.owner.panes.indexOf(this)
  }
  setStretchFactor(f: number) {
    this.stretch = f
  }
}
class FakeSeries implements SeriesLike {
  setData = vi.fn()
  applyOptions = vi.fn()
  attachPrimitive = vi.fn()
  detachPrimitive = vi.fn()
  options: Record<string, unknown>
  constructor(public pane: FakePane, opts: unknown) {
    this.options = { ...(opts as Record<string, unknown>) }
    this.applyOptions.mockImplementation((o: Record<string, unknown>) => Object.assign(this.options, o))
  }
  getPane() {
    return this.pane
  }
}

function makeChart(initialRange: RangeLike | null = { from: 100, to: 200 }, opts: { shiftOnPane?: number; shiftOnData?: number } = {}) {
  const owner = { panes: [] as FakePane[] }
  owner.panes.push(new FakePane(owner))
  let range = initialRange
  const timeScale = {
    getVisibleLogicalRange: () => range,
    setVisibleLogicalRange: vi.fn((r: RangeLike) => {
      range = { ...r }
    }),
    fitContent: vi.fn()
  }
  const all: FakeSeries[] = []
  const chart: ChartLike & { _series: FakeSeries[]; _owner: typeof owner; ts: typeof timeScale } = {
    ts: timeScale,
    _series: all,
    _owner: owner,
    timeScale: () => timeScale,
    addSeries: vi.fn((_def: unknown, options: unknown, paneIndex = 0) => {
      const pane = owner.panes[paneIndex]
      if (!pane) throw new Error(`no pane ${paneIndex}`)
      const s = new FakeSeries(pane, options)
      s.setData.mockImplementation(() => {
        if (opts.shiftOnData && range) range = { from: range.from + opts.shiftOnData, to: range.to + opts.shiftOnData }
      })
      all.push(s)
      return s
    }),
    removeSeries: vi.fn((s: SeriesLike) => {
      const fs = s as FakeSeries
      all.splice(all.indexOf(fs), 1)
      const pane = fs.pane
      if (!all.some((x) => x.pane === pane) && owner.panes.indexOf(pane) > 0) owner.panes.splice(owner.panes.indexOf(pane), 1)
    }),
    panes: () => owner.panes,
    addPane: vi.fn(() => {
      const p = new FakePane(owner)
      owner.panes.push(p)
      if (opts.shiftOnPane && range) range = { from: range.from + opts.shiftOnPane, to: range.to + opts.shiftOnPane }
      return p
    })
  }
  return chart
}

function makeCandles() {
  return {
    setData: vi.fn(), applyOptions: vi.fn(), attachPrimitive: vi.fn(), detachPrimitive: vi.fn(),
    getPane: () => ({ paneIndex: () => 0, setStretchFactor: vi.fn() })
  } as unknown as SeriesLike & { attachPrimitive: ReturnType<typeof vi.fn>; detachPrimitive: ReturnType<typeof vi.fn> }
}

const line = (id: string, pane = 'main', values: number[] = [1, 2, 3], over: Partial<LineLayer> = {}): LineLayer => ({
  id, name: id, color: '#3b82f6', lineWidth: 2, lineStyle: 'solid', pane,
  data: values.map((v, i) => ({ time: 1000 + i * 60, value: v })), ...over
})
const zoneGroup = (key: string, n = 2): Group<ZoneItem> => ({
  key, label: key, color: '#0f0',
  items: Array.from({ length: n }, (_, i) => ({ id: `${key}${i}`, label: key, startPos: i, endPos: i + 3, top: 10, bottom: 5, fillColor: 'rgba(0,255,0,.2)', borderColor: 'rgba(0,255,0,.6)' }))
})
const levelGroup = (key: string): Group<LevelItem> => ({
  key, label: key, color: '#f90',
  items: [{ id: key + '1', label: key, price: 7, startPos: 1, endPos: null, color: '#f90', lineStyle: 'dashed' }]
})
const markerGroup = (key: string, times: number[], color = '#ef4444'): Group<MarkerItem> => ({
  key, label: key, color,
  items: times.map((time) => ({ time, position: 'aboveBar', shape: 'arrowDown', color, text: key }))
})
const model = (over: Partial<OverlayModel> = {}): OverlayModel => ({ lines: [], zones: [], levels: [], markers: [], ...over })
const lookup = (over: Record<string, { visible: boolean; opacity: number }> = {}): StyleLookup => (k) => over[k] ?? { visible: true, opacity: 1 }

function setup(range: RangeLike | null = { from: 100, to: 200 }, chartOpts = {}) {
  const chart = makeChart(range, chartOpts)
  const candles = makeCandles()
  const markers: MarkerSpec[][] = []
  const detach = vi.fn()
  const layers = new OverlayLayers(chart, candles, {
    schedule: (cb) => cb(),
    createMarkers: () => ({ setMarkers: (m) => markers.push(m), detach })
  })
  return { chart, candles, layers, markers, detach }
}

// ---------------------------------------------------------------- viewport preservation
describe('viewport preservation (spec section 5: never fitContent on reload)', () => {
  it('never calls fitContent and restores the saved range after applying overlays', () => {
    const { chart, layers } = setup({ from: 100, to: 200 })
    layers.apply(model({ lines: [line('ema'), line('rsi', 'rsi')], zones: [zoneGroup('Bullish FVG')] }), lookup())
    expect(chart.ts.fitContent).not.toHaveBeenCalled()
    expect(chart.ts.setVisibleLogicalRange).toHaveBeenCalledWith({ from: 100, to: 200 })
    expect(chart.ts.getVisibleLogicalRange()).toEqual({ from: 100, to: 200 })
  })

  it('guards against pane creation (or data) shifting the range', () => {
    const { chart, layers } = setup({ from: 100, to: 200 }, { shiftOnPane: 7, shiftOnData: 3 })
    layers.apply(model({ lines: [line('rsi', 'rsi')] }), lookup())
    expect(chart.ts.getVisibleLogicalRange()).toEqual({ from: 100, to: 200 }) // the shift happened, then was undone
    expect(chart.ts.fitContent).not.toHaveBeenCalled()
  })

  it('every reload restores the viewport the user has at that moment', () => {
    const { chart, layers } = setup({ from: 100, to: 200 })
    layers.apply(model({ lines: [line('ema')] }), lookup())
    chart.ts.setVisibleLogicalRange({ from: 5000, to: 5120 }) // the user scrolled / zoomed
    chart.ts.setVisibleLogicalRange.mockClear()
    layers.apply(model({ lines: [line('ema', 'main', [9, 8, 7])] }), lookup()) // indicator reload on save
    expect(chart.ts.setVisibleLogicalRange).toHaveBeenCalledWith({ from: 5000, to: 5120 })
    expect(chart.ts.getVisibleLogicalRange()).toEqual({ from: 5000, to: 5120 })
    expect(chart.ts.fitContent).not.toHaveBeenCalled()
  })

  it('a second restore is scheduled for the next frame and only acts if the range drifted', () => {
    const pending: (() => void)[] = []
    const ts = {
      range: { from: 10, to: 20 } as RangeLike | null,
      getVisibleLogicalRange() { return this.range },
      setVisibleLogicalRange: vi.fn(function (this: { range: RangeLike | null }, r: RangeLike) { this.range = r }),
      fitContent: vi.fn()
    }
    const bound = { ...ts, setVisibleLogicalRange: vi.fn((r: RangeLike) => { ts.range = r }), getVisibleLogicalRange: () => ts.range }
    preserveViewport(bound, () => { ts.range = { from: 50, to: 60 } }, (cb) => pending.push(cb))
    expect(bound.setVisibleLogicalRange).toHaveBeenCalledTimes(1)
    pending[0]() // range is back at {10,20}: no second call
    expect(bound.setVisibleLogicalRange).toHaveBeenCalledTimes(1)
    ts.range = { from: 99, to: 120 } // something moved it before the frame
    pending[0]()
    expect(bound.setVisibleLogicalRange).toHaveBeenCalledTimes(2)
    expect(ts.range).toEqual({ from: 10, to: 20 })
    expect(bound.fitContent).not.toHaveBeenCalled()
  })

  it('a container resize restores the logical range and never calls fitContent', () => {
    const pending: (() => void)[] = []
    let range: RangeLike | null = { from: 40, to: 90 }
    const fitContent = vi.fn()
    const resize = vi.fn((w: number) => {
      // lightweight-charts keeps bar spacing on resize, which moves the logical range; we put it back
      if (range) range = { from: range.from - w / 100, to: range.to }
    })
    const chart = {
      resize,
      timeScale: () => ({
        getVisibleLogicalRange: () => range,
        setVisibleLogicalRange: (r: RangeLike) => {
          range = { ...r }
        },
        fitContent
      })
    }
    resizeChartPreservingRange(chart, 800, 600, (cb) => pending.push(cb))
    expect(resize).toHaveBeenCalledWith(800, 600)
    expect(range).toEqual({ from: 40, to: 90 })
    range = { from: 1, to: 2 }
    pending[0]!()
    expect(range).toEqual({ from: 40, to: 90 })
    expect(fitContent).not.toHaveBeenCalled()
    resize.mockClear()
    resizeChartPreservingRange(chart, 0, 0, (cb) => pending.push(cb))
    expect(resize).not.toHaveBeenCalled()
  })

  it('a deferred restore is void once the viewport was deliberately changed (timeframe switch race)', () => {
    const pending: (() => void)[] = []
    const chart = makeChart({ from: 29300, to: 29500 }) // range on the 1h chart
    const layers = new OverlayLayers(chart, makeCandles(), {
      schedule: (cb) => pending.push(cb),
      createMarkers: () => ({ setMarkers: () => undefined, detach: () => undefined })
    })
    layers.apply(model({ lines: [line('ema')] }), lookup()) // saves the 1h range, schedules a restore
    // ... the user switches to 5m before the next frame: the chart recenters on the new bars
    layers.cancelPendingRestore()
    chart.ts.setVisibleLogicalRange({ from: 23380, to: 23589 })
    chart.ts.setVisibleLogicalRange.mockClear()
    pending.forEach((cb) => cb()) // the stale deferred restore fires now
    expect(chart.ts.setVisibleLogicalRange).not.toHaveBeenCalled()
    expect(chart.ts.getVisibleLogicalRange()).toEqual({ from: 23380, to: 23589 }) // the new viewport survived
  })

  it('a newer apply supersedes an older pending restore (only the latest restores)', () => {
    const pending: (() => void)[] = []
    const chart = makeChart({ from: 10, to: 20 })
    const layers = new OverlayLayers(chart, makeCandles(), {
      schedule: (cb) => pending.push(cb),
      createMarkers: () => ({ setMarkers: () => undefined, detach: () => undefined })
    })
    layers.apply(model({ lines: [line('a')] }), lookup())
    chart.ts.setVisibleLogicalRange({ from: 30, to: 40 }) // user scrolls
    layers.apply(model({ lines: [line('a')] }), lookup()) // reload -> saves {30,40}
    chart.ts.setVisibleLogicalRange.mockClear()
    chart.ts.setVisibleLogicalRange({ from: 99, to: 109 }) // drift before the frame
    chart.ts.setVisibleLogicalRange.mockClear()
    pending.forEach((cb) => cb())
    // only the second apply's restore ran: back to {30,40}, never to the first apply's {10,20}
    expect(chart.ts.getVisibleLogicalRange()).toEqual({ from: 30, to: 40 })
    expect(chart.ts.setVisibleLogicalRange).toHaveBeenCalledTimes(1)
  })

  it('without a visible range yet (empty chart) nothing is set', () => {
    const { chart, layers } = setup(null)
    layers.apply(model({ lines: [line('ema')] }), lookup())
    expect(chart.ts.setVisibleLogicalRange).not.toHaveBeenCalled()
    expect(chart.ts.fitContent).not.toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------- reconcile
describe('in-place reconciliation', () => {
  it('lines: same id is reused (no flicker), data only re-pushed when it changed, stale ids removed', () => {
    const { chart, layers } = setup()
    layers.apply(model({ lines: [line('a'), line('b')] }), lookup())
    expect(chart._series).toHaveLength(2)
    const [a, b] = chart._series
    expect(a.setData).toHaveBeenCalledTimes(1)

    layers.apply(model({ lines: [line('a'), line('b')] }), lookup()) // identical output
    expect(chart.removeSeries).not.toHaveBeenCalled()
    expect(chart._series).toEqual([a, b]) // same objects
    expect(a.setData).toHaveBeenCalledTimes(1) // unchanged data is not re-pushed

    layers.apply(model({ lines: [line('a', 'main', [5, 6, 7]), line('c')] }), lookup())
    expect(a.setData).toHaveBeenCalledTimes(2) // changed data updated in place
    expect(chart.removeSeries).toHaveBeenCalledTimes(1)
    expect(chart.removeSeries).toHaveBeenCalledWith(b) // 'b' is gone
    expect(layers.lineIds.sort()).toEqual(['a', 'c'])
    expect(chart.addSeries).toHaveBeenCalledTimes(3)
  })

  it('lines: color / width changes are applied via applyOptions without recreating the series', () => {
    const { chart, layers } = setup()
    layers.apply(model({ lines: [line('a')] }), lookup())
    const a = chart._series[0]
    layers.apply(model({ lines: [line('a', 'main', [1, 2, 3], { color: '#ff0000', lineWidth: 3 })] }), lookup())
    expect(chart._series[0]).toBe(a)
    expect(a.options).toMatchObject({ color: '#ff0000', lineWidth: 3 })
  })

  it('zones/levels: one primitive per group (many items), reused across reloads, stale groups detached', () => {
    const { candles, layers } = setup()
    layers.apply(model({ zones: [zoneGroup('Bullish FVG', 200), zoneGroup('Bearish FVG', 200)], levels: [levelGroup('Asia High')] }), lookup())
    expect(candles.attachPrimitive).toHaveBeenCalledTimes(3) // 3 groups -> 3 primitives, not 401
    const first = candles.attachPrimitive.mock.calls.map((c) => c[0])

    layers.apply(model({ zones: [zoneGroup('Bullish FVG', 150)], levels: [levelGroup('Asia High')] }), lookup())
    expect(candles.attachPrimitive).toHaveBeenCalledTimes(3) // nothing re-attached
    expect(candles.detachPrimitive).toHaveBeenCalledTimes(1) // 'Bearish FVG' removed
    expect(candles.detachPrimitive.mock.calls[0][0]).toBe(first[1])
    expect(layers.zoneKeys).toEqual(['Bullish FVG'])
    expect(layers.levelKeys).toEqual(['Asia High'])
  })

  it('an empty model removes everything; dispose cleans up', () => {
    const { chart, candles, layers, detach } = setup()
    layers.apply(model({ lines: [line('a'), line('r', 'rsi')], zones: [zoneGroup('Z')], levels: [levelGroup('L')] }), lookup())
    layers.apply(model(), lookup())
    expect(chart._series).toHaveLength(0)
    expect(chart._owner.panes).toHaveLength(1) // the rsi pane went with its last series
    expect(candles.detachPrimitive).toHaveBeenCalledTimes(2)
    layers.apply(model({ lines: [line('a')] }), lookup())
    layers.dispose()
    expect(chart._series).toHaveLength(0)
    expect(detach).toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------- panes
describe('sub-panes', () => {
  it('"main" lines go to pane 0; each other pane name gets one pane, shared by its lines', () => {
    const { chart, layers } = setup()
    layers.apply(model({ lines: [line('ema'), line('rsi', 'rsi'), line('ob', 'rsi'), line('macd', 'macd')] }), lookup())
    expect(chart.addPane).toHaveBeenCalledTimes(2)
    const paneOf = (id: string) => chart._series[['ema', 'rsi', 'ob', 'macd'].indexOf(id)].pane.paneIndex()
    expect([paneOf('ema'), paneOf('rsi'), paneOf('ob'), paneOf('macd')]).toEqual([0, 1, 1, 2])
    expect(chart._owner.panes.map((p) => p.stretch)).toEqual([MAIN_STRETCH, SUB_STRETCH, SUB_STRETCH])
  })

  it('a pane is removed when its last line goes away; remaining lines keep working', () => {
    const { chart, layers } = setup()
    layers.apply(model({ lines: [line('rsi', 'rsi'), line('macd', 'macd')] }), lookup())
    layers.apply(model({ lines: [line('macd', 'macd')] }), lookup())
    expect(chart._owner.panes).toHaveLength(2)
    layers.apply(model({ lines: [line('macd', 'macd'), line('rsi2', 'rsi')] }), lookup())
    expect(chart._owner.panes).toHaveLength(3)
    expect(chart._series.find((s) => s.options.color)!.pane.paneIndex()).toBeGreaterThan(0)
  })

  it('clearLineData empties the series (before candles change timeframe) and the next apply re-pushes them', () => {
    const { chart, layers } = setup()
    layers.apply(model({ lines: [line('a'), line('r', 'rsi')] }), lookup())
    const [a, r] = chart._series
    a.setData.mockClear()
    r.setData.mockClear()
    layers.clearLineData()
    expect(a.setData).toHaveBeenCalledWith([])
    expect(r.setData).toHaveBeenCalledWith([])
    layers.clearLineData() // idempotent: nothing more to clear
    expect(a.setData).toHaveBeenCalledTimes(1)
    layers.apply(model({ lines: [line('a'), line('r', 'rsi')] }), lookup()) // same data as before
    expect(a.setData).toHaveBeenCalledTimes(2)
    expect(a.setData).toHaveBeenLastCalledWith(line('a').data) // re-pushed although unchanged since the clear
    expect(chart._series).toEqual([a, r]) // same series objects: no flicker, no pane churn
    expect(chart._owner.panes).toHaveLength(2)
  })

  it('a line whose pane changed is recreated in the new pane', () => {
    const { chart, layers } = setup()
    layers.apply(model({ lines: [line('x', 'main')] }), lookup())
    layers.apply(model({ lines: [line('x', 'rsi')] }), lookup())
    expect(chart._series).toHaveLength(1)
    expect(chart._series[0].pane.paneIndex()).toBe(1)
    expect(chart.ts.fitContent).not.toHaveBeenCalled()
  })

  it('no stretch factors are touched while there is only the main pane', () => {
    const { chart, layers } = setup()
    layers.apply(model({ lines: [line('ema')] }), lookup())
    expect(chart._owner.panes[0].stretch).toBeNull()
  })
})

// ---------------------------------------------------------------- markers + styles
describe('markers', () => {
  it('are sorted by time across groups and hidden groups are excluded', () => {
    const { layers, markers } = setup()
    const m = model({ markers: [markerGroup('BSL Sweep', [300, 100]), markerGroup('SSL Sweep', [200], '#10b981')] })
    layers.apply(m, lookup())
    expect(markers.at(-1)!.map((x) => [x.time, x.text])).toEqual([[100, 'BSL Sweep'], [200, 'SSL Sweep'], [300, 'BSL Sweep']])
    layers.restyle(lookup({ 'marker:BSL Sweep': { visible: false, opacity: 1 } }))
    expect(markers.at(-1)!.map((x) => x.text)).toEqual(['SSL Sweep'])
  })

  it('opacity scales the marker color alpha', () => {
    const { layers, markers } = setup()
    layers.apply(model({ markers: [markerGroup('BSL Sweep', [100])] }), lookup({ 'marker:BSL Sweep': { visible: true, opacity: 0.5 } }))
    expect(markers.at(-1)![0].color).toBe('rgba(239, 68, 68, 0.5)')
  })
})

describe('legend styles (renderer-only: visibility + opacity)', () => {
  it('restyle updates series options and primitive styles without touching data or viewport', () => {
    const { chart, candles, layers } = setup()
    layers.apply(model({ lines: [line('ema')], zones: [zoneGroup('Bullish FVG')], levels: [levelGroup('Asia High')] }), lookup())
    const s = chart._series[0]
    const setDataCalls = s.setData.mock.calls.length
    chart.ts.setVisibleLogicalRange.mockClear()
    layers.restyle(lookup({
      'line:ema': { visible: false, opacity: 0.5 },
      'zone:Bullish FVG': { visible: false, opacity: 1 },
      'level:Asia High': { visible: true, opacity: 0.3 }
    }))
    expect(s.options.visible).toBe(false)
    expect(s.options.color).toBe('rgba(59, 130, 246, 0.5)')
    expect(s.setData.mock.calls.length).toBe(setDataCalls)
    expect(chart.ts.setVisibleLogicalRange).not.toHaveBeenCalled()
    const prims = candles.attachPrimitive.mock.calls.map((c) => c[0] as { currentStyle: { visible: boolean; opacity: number } })
    expect(prims[0].currentStyle).toEqual({ visible: false, opacity: 1 })
    expect(prims[1].currentStyle).toEqual({ visible: true, opacity: 0.3 })
  })

  it('styles keyed by layer id survive a reload (new output, same ids)', () => {
    const { chart, layers } = setup()
    const styles = lookup({ 'line:ema': { visible: false, opacity: 0.4 } })
    layers.apply(model({ lines: [line('ema')] }), styles)
    layers.apply(model({ lines: [line('ema', 'main', [3, 4, 5])] }), styles)
    expect(chart._series[0].options.visible).toBe(false)
  })

  it('the error state dims every layer (last good output stays visible)', () => {
    const { chart, candles, layers } = setup()
    layers.apply(model({ lines: [line('ema')], zones: [zoneGroup('Z')] }), lookup())
    layers.restyle(lookup(), ERROR_DIM)
    expect(chart._series[0].options.color).toBe(`rgba(59, 130, 246, ${ERROR_DIM})`)
    expect((candles.attachPrimitive.mock.calls[0][0] as { currentStyle: { opacity: number } }).currentStyle.opacity).toBe(ERROR_DIM)
    layers.restyle(lookup(), 1)
    expect(chart._series[0].options.color).toBe('#3b82f6')
  })
})

// ---------------------------------------------------------------- backtest trades
const tItem = (id: string, entry: number, exit: number, win = true): TradeItem => ({
  id, side: 'LONG', entryPos: 5, exitPos: 8, entryTime: entry, exitTime: exit, entryPrice: 100, exitPrice: 110,
  stopLoss: 95, takeProfit: 112, pnl: win ? 100 : -50, win
})
const tOpts: TradeRenderOptions = { winColor: '#00ff00', lossColor: '#ff0000', showBoxes: true, selectedId: null }

describe('trade overlay', () => {
  it('attaches ONE primitive for all trades, never fits the content and preserves the viewport', () => {
    const { chart, candles, layers } = setup({ from: 100, to: 200 }, { shiftOnData: 4 })
    layers.setTrades([tItem('T-1', 1000, 1300), tItem('T-2', 1600, 1900, false)], tOpts, lookup())
    expect(candles.attachPrimitive).toHaveBeenCalledTimes(1)
    layers.setTrades([tItem('T-1', 1000, 1300)], tOpts, lookup())
    expect(candles.attachPrimitive).toHaveBeenCalledTimes(1) // reused
    expect(chart.ts.fitContent).not.toHaveBeenCalled()
    expect(chart.ts.getVisibleLogicalRange()).toEqual({ from: 100, to: 200 })
  })

  it('merges entry/exit markers with the indicator markers into ONE time-sorted set', () => {
    const { layers, markers } = setup()
    layers.apply(model({ markers: [markerGroup('BSL Sweep', [1150, 1700])] }), lookup())
    layers.setTrades([tItem('T-1', 1000, 1300)], tOpts, lookup())
    const last = markers[markers.length - 1]
    expect(last.map((m) => m.time)).toEqual([1000, 1150, 1300, 1700])
    expect(last.filter((m) => m.shape === 'arrowUp' || m.shape === 'square')).toHaveLength(2)
    expect(last.filter((m) => m.text === 'BSL Sweep')).toHaveLength(2)
  })

  it('an indicator re-apply keeps the trade markers (and vice versa)', () => {
    const { layers, markers } = setup()
    layers.setTrades([tItem('T-1', 1000, 1300)], tOpts, lookup())
    layers.apply(model({ markers: [markerGroup('X', [1100])] }), lookup())
    expect(markers[markers.length - 1].map((m) => m.time)).toEqual([1000, 1100, 1300])
  })

  it('the legend eye hides trade markers and the primitive; opacity scales the colours; the error dim is separate', () => {
    const { layers, markers } = setup()
    layers.setTrades([tItem('T-1', 1000, 1300)], tOpts, lookup())
    layers.restyle(lookup({ [TRADE_LAYER_KEY]: { visible: false, opacity: 1 } }))
    expect(markers[markers.length - 1]).toEqual([])
    layers.restyle(lookup({ [TRADE_LAYER_KEY]: { visible: true, opacity: 0.5 } }))
    expect(markers[markers.length - 1][0].color).toBe('rgba(0, 255, 0, 0.5)')
    layers.restyle(lookup(), 1, ERROR_DIM) // the last backtest failed: trades dim, indicator overlays do not
    expect(markers[markers.length - 1][0].color).toBe(`rgba(0, 255, 0, ${ERROR_DIM})`)
  })

  it('selection / colour changes update markers without touching the viewport', () => {
    const { chart, layers, markers } = setup()
    layers.setTrades([tItem('T-1', 1000, 1300)], tOpts, lookup())
    chart.ts.setVisibleLogicalRange.mockClear()
    layers.setTradeOptions({ ...tOpts, selectedId: 'T-1', winColor: '#0000ff' })
    const last = markers[markers.length - 1]
    expect(last[0]).toMatchObject({ text: 'T-1', color: '#0000ff' })
    expect(chart.ts.setVisibleLogicalRange).not.toHaveBeenCalled()
  })

  it('empty trades clear the markers; dispose detaches the primitive', () => {
    const { candles, layers, markers } = setup()
    layers.setTrades([tItem('T-1', 1000, 1300)], tOpts, lookup())
    layers.setTrades([], tOpts, lookup())
    expect(markers[markers.length - 1]).toEqual([])
    layers.dispose()
    expect(candles.detachPrimitive).toHaveBeenCalledTimes(1)
  })
})
