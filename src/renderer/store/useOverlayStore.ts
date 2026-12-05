import { create } from 'zustand'
import type { LegendEntry } from '../chart/overlayModel'
import type { LayerStyle } from '../chart/primitives/ZoneBoxPrimitive'

export const DEFAULT_LAYER_STYLE: LayerStyle = { visible: true, opacity: 1 }
export const MIN_OPACITY = 0.1

interface OverlayState {
  /** per layer key (`line:<id>`, `zone:<group>` ...). Keyed by stable ids/labels, so it survives indicator reloads. */
  styles: Record<string, LayerStyle>
  /** what the legend shows: derived from the overlay model last applied to the chart */
  legend: LegendEntry[]
  /** the "Backtest Trades" row (empty until a backtest produced trades) */
  tradeLegend: LegendEntry[]
  collapsed: boolean
  setLegend: (entries: LegendEntry[]) => void
  setTradeLegend: (entries: LegendEntry[]) => void
  setVisible: (key: string, visible: boolean) => void
  setOpacity: (key: string, opacity: number) => void
  toggleCollapsed: () => void
  resetStyles: () => void
}

export const useOverlayStore = create<OverlayState>((set) => ({
  styles: {},
  legend: [],
  tradeLegend: [],
  collapsed: false,
  setLegend: (legend) => set({ legend }),
  setTradeLegend: (tradeLegend) => set({ tradeLegend }),
  setVisible: (key, visible) =>
    set((s) => ({ styles: { ...s.styles, [key]: { ...(s.styles[key] ?? DEFAULT_LAYER_STYLE), visible } } })),
  setOpacity: (key, opacity) =>
    set((s) => ({
      styles: {
        ...s.styles,
        [key]: { ...(s.styles[key] ?? DEFAULT_LAYER_STYLE), opacity: Math.min(1, Math.max(MIN_OPACITY, opacity)) }
      }
    })),
  toggleCollapsed: () => set((s) => ({ collapsed: !s.collapsed })),
  resetStyles: () => set({ styles: {} })
}))

/** Style lookup bound to the current state (what OverlayLayers consumes). */
export function styleLookup(styles: Record<string, LayerStyle>): (key: string) => LayerStyle {
  return (key) => styles[key] ?? DEFAULT_LAYER_STYLE
}
