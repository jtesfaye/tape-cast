import { beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_LAYER_STYLE, MIN_OPACITY, styleLookup, useOverlayStore } from './useOverlayStore'

describe('useOverlayStore (legend state)', () => {
  beforeEach(() => useOverlayStore.setState({ styles: {}, legend: [], collapsed: false }))

  it('layers default to visible at full opacity', () => {
    const look = styleLookup(useOverlayStore.getState().styles)
    expect(look('zone:Bullish FVG')).toEqual(DEFAULT_LAYER_STYLE)
  })

  it('eye toggle and opacity are stored per layer key and independent of each other', () => {
    const st = useOverlayStore.getState
    st().setVisible('zone:Bullish FVG', false)
    st().setOpacity('zone:Bullish FVG', 0.4)
    st().setOpacity('line:ema', 0.7)
    expect(st().styles['zone:Bullish FVG']).toEqual({ visible: false, opacity: 0.4 })
    expect(st().styles['line:ema']).toEqual({ visible: true, opacity: 0.7 })
    st().setVisible('line:ema', false)
    expect(st().styles['line:ema']).toEqual({ visible: false, opacity: 0.7 })
  })

  it('opacity is clamped to [MIN_OPACITY, 1] so a layer cannot vanish by slider', () => {
    const st = useOverlayStore.getState
    st().setOpacity('k', 0)
    expect(st().styles.k.opacity).toBe(MIN_OPACITY)
    st().setOpacity('k', 7)
    expect(st().styles.k.opacity).toBe(1)
  })

  it('styles survive new legend contents (indicator reload) and are reset only on request', () => {
    const st = useOverlayStore.getState
    st().setVisible('level:Asia High', false)
    st().setLegend([{ key: 'level:Asia High', kind: 'level', label: 'Asia High', color: '#f59e0b', count: 10 }])
    st().setLegend([{ key: 'level:Asia High', kind: 'level', label: 'Asia High', color: '#f59e0b', count: 11 }]) // reload
    expect(st().styles['level:Asia High'].visible).toBe(false)
    expect(styleLookup(st().styles)('level:Asia High').visible).toBe(false)
    st().resetStyles()
    expect(st().styles).toEqual({})
  })

  it('collapse toggles', () => {
    useOverlayStore.getState().toggleCollapsed()
    expect(useOverlayStore.getState().collapsed).toBe(true)
  })
})
