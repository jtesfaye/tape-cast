import { describe, expect, it } from 'vitest'
import type { IndicatorOutputPayload } from '@shared/types'
import { BarIndex } from './barIndex'
import { buildOverlayModel, groupLabel, legendEntries, snapLine } from './overlayModel'

const T0 = Date.UTC(2024, 2, 12, 14, 0, 0) / 1000
const bars5 = Array.from({ length: 100 }, (_, i) => T0 + i * 300)
const idx5 = new BarIndex(bars5, '5m')

const payload = (over: Partial<IndicatorOutputPayload['overlays']> = {}): IndicatorOutputPayload => ({
  meta: { script_name: 's.py', execution_ms: 1, error: null },
  overlays: { lines: [], zones: [], horizontal_levels: [], markers: [], ...over }
})

describe('groupLabel', () => {
  it('strips trailing numbers / dates / ids so many items share one group', () => {
    expect(groupLabel('Bullish FVG', 'fvg_bull_1710')).toBe('Bullish FVG')
    expect(groupLabel('Asia High 2024-03-12', 'x')).toBe('Asia High')
    expect(groupLabel('Zone 3', 'z3')).toBe('Zone')
    expect(groupLabel('Level #12', 'l12')).toBe('Level')
    expect(groupLabel('Swing High (3)', 'sh')).toBe('Swing High')
    expect(groupLabel('', 'fvg_bull_1710000')).toBe('fvg_bull')
    expect(groupLabel('20 EMA', 'ema')).toBe('20 EMA')
    expect(groupLabel('', '')).toBe('items')
  })
})

describe('snapLine', () => {
  it('keeps one point per bar (last wins), drops points outside the bars, stays increasing', () => {
    const out = snapLine(
      [
        { time: T0 - 600, value: 1 }, // before the first bar
        { time: T0 + 10, value: 2 }, // bar 0
        { time: T0 + 200, value: 3 }, // bar 0 again -> last wins
        { time: T0 + 300, value: 4 },
        { time: T0 + 99 * 300 + 400, value: 5 } // after the last bar
      ],
      idx5
    )
    expect(out).toEqual([{ time: T0, value: 3 }, { time: T0 + 300, value: 4 }])
  })

  it('resamples a fine line onto a coarse chart by taking the last value per bar', () => {
    const hour = new BarIndex([T0, T0 + 3600, T0 + 7200], '1h')
    const fine = Array.from({ length: 24 }, (_, i) => ({ time: T0 + i * 300, value: i }))
    expect(snapLine(fine, hour)).toEqual([{ time: T0, value: 11 }, { time: T0 + 3600, value: 23 }])
  })

  it('a coarse line on a fine chart lands on the containing bars (sparse, still valid)', () => {
    const coarse = [{ time: T0, value: 1 }, { time: T0 + 3600, value: 2 }]
    expect(snapLine(coarse, idx5)).toEqual([{ time: T0, value: 1 }, { time: T0 + 3600, value: 2 }])
  })
})

describe('buildOverlayModel', () => {
  it('returns an empty model without output or bars', () => {
    expect(buildOverlayModel(null, idx5).lines).toEqual([])
    expect(buildOverlayModel(payload({ markers: [{ time: T0, position: 'aboveBar', shape: 'circle', color: '#f00', text: 'x' }] }), new BarIndex([], '5m')).markers).toEqual([])
  })

  it('groups 200 zones into one row per label with positions on the current bars', () => {
    const zones = Array.from({ length: 200 }, (_, i) => ({
      id: `fvg_${i}`, label: i % 2 ? 'Bearish FVG' : 'Bullish FVG',
      startTime: T0 + (i % 90) * 300, endTime: T0 + ((i % 90) + 5) * 300,
      topPrice: 110, bottomPrice: 100, fillColor: 'rgba(0,255,0,0.2)', borderColor: 'rgba(0,255,0,0.6)'
    }))
    const m = buildOverlayModel(payload({ zones }), idx5)
    expect(m.zones.map((g) => [g.key, g.items.length])).toEqual([['Bullish FVG', 100], ['Bearish FVG', 100]])
    const z0 = m.zones[0].items[0]
    expect(z0).toMatchObject({ startPos: -0.5, endPos: 5.5, top: 110, bottom: 100 })
    expect(legendEntries(m).map((e) => [e.key, e.count])).toEqual([['zone:Bullish FVG', 100], ['zone:Bearish FVG', 100]])
  })

  it('levels: endTime null stays null (ray to the right edge); others map to the bar right edge', () => {
    const m = buildOverlayModel(
      payload({
        horizontal_levels: [
          { id: 'a_1', label: 'Asia High 1', price: 105, startTime: T0, endTime: null, color: '#f59e0b', lineStyle: 'dashed' },
          { id: 'a_2', label: 'Asia High 2', price: 106, startTime: T0, endTime: T0 + 900, color: '#f59e0b', lineStyle: 'solid' }
        ]
      }),
      idx5
    )
    expect(m.levels).toHaveLength(1)
    expect(m.levels[0].key).toBe('Asia High')
    expect(m.levels[0].items.map((i) => i.endPos)).toEqual([null, 3.5])
  })

  it('markers: snapped to bar times, unsnappable ones dropped, grouped by text', () => {
    const mk = (time: number, text: string) => ({ time, position: 'aboveBar' as const, shape: 'arrowDown' as const, color: '#ef4444', text })
    const m = buildOverlayModel(
      payload({ markers: [mk(T0 + 17, 'BSL Sweep'), mk(T0 + 400, 'BSL Sweep'), mk(T0 - 9999, 'BSL Sweep'), mk(T0, 'SSL Sweep')] }),
      idx5
    )
    expect(m.markers.map((g) => [g.key, g.items.map((i) => i.time)])).toEqual([
      ['BSL Sweep', [T0, T0 + 300]],
      ['SSL Sweep', [T0]]
    ])
  })

  it('lines keep pane / style and are snapped; legend rows note sub-panes', () => {
    const m = buildOverlayModel(
      payload({
        lines: [
          { id: 'ema', name: '20 EMA', color: '#3b82f6', lineWidth: 2, pane: 'main', data: [{ time: T0 + 5, value: 1 }] },
          { id: 'rsi', name: 'RSI(14)', color: '#a78bfa', lineWidth: 1, pane: 'rsi', lineStyle: 'dashed', data: [{ time: T0, value: 50 }] }
        ]
      }),
      idx5
    )
    expect(m.lines[0]).toMatchObject({ pane: 'main', lineStyle: 'solid', data: [{ time: T0, value: 1 }] })
    expect(m.lines[1]).toMatchObject({ pane: 'rsi', lineStyle: 'dashed' })
    expect(legendEntries(m).map((e) => [e.key, e.pane])).toEqual([['line:ema', undefined], ['line:rsi', 'rsi']])
  })
})
