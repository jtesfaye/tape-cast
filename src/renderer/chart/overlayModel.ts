import type { IndicatorOutputPayload, MarkerOverlay, TimeValue } from '@shared/types'
import type { BarIndex } from './barIndex'

export type LayerKind = 'line' | 'zone' | 'level' | 'marker' | 'trade'
export type LineStyleName = 'solid' | 'dashed' | 'dotted'

export interface LineLayer {
  id: string
  name: string
  color: string
  lineWidth: number
  lineStyle: LineStyleName
  /** "main" or a sub-pane name */
  pane: string
  /** snapped to the loaded bars: strictly increasing, one point per bar (last value wins) */
  data: TimeValue[]
}

/** Zone with its edges already mapped to logical positions on the current bars. */
export interface ZoneItem {
  id: string
  label: string
  startPos: number
  endPos: number
  top: number
  bottom: number
  fillColor: string
  borderColor: string
}

export interface LevelItem {
  id: string
  label: string
  price: number
  startPos: number
  /** null = extend to the right edge of the pane */
  endPos: number | null
  color: string
  lineStyle: LineStyleName
}

export interface MarkerItem {
  /** snapped bar time */
  time: number
  position: MarkerOverlay['position']
  shape: MarkerOverlay['shape']
  color: string
  text: string
}

export interface Group<T> {
  /** stable key (legend state is stored under it) */
  key: string
  label: string
  /** representative color for the legend swatch */
  color: string
  items: T[]
}

export interface OverlayModel {
  lines: LineLayer[]
  zones: Group<ZoneItem>[]
  levels: Group<LevelItem>[]
  markers: Group<MarkerItem>[]
}

export const EMPTY_MODEL: OverlayModel = { lines: [], zones: [], levels: [], markers: [] }

/**
 * Group name for a zone/level/marker: its label without trailing numbers/dates/ids, so that 200
 * "Bullish FVG" zones (or "Asia High 2024-03-12" levels) become one legend row. Falls back to the id prefix.
 */
export function groupLabel(label: string, id: string): string {
  const strip = (s: string) =>
    s
      .replace(/[\s#:(\[_-]*\d[\w:.\-/)\]]*$/, '')
      .replace(/[\s#:(\[_-]+$/, '')
      .trim()
  const fromLabel = strip(label)
  if (fromLabel) return fromLabel
  const fromId = strip(id)
  return fromId || label || id || 'items'
}

/** Strictly increasing, one point per bar. Points outside the loaded bars are dropped. */
export function snapLine(points: readonly TimeValue[], index: BarIndex): TimeValue[] {
  const out: TimeValue[] = []
  for (const p of points) {
    const t = index.snap(p.time)
    if (t === null) continue
    const last = out[out.length - 1]
    if (last && last.time === t) last.value = p.value // several points in one bar: the last wins
    else if (!last || t > last.time) out.push({ time: t, value: p.value })
    // (t < last.time: unsorted input, ignored)
  }
  return out
}

function addToGroup<T>(map: Map<string, Group<T>>, key: string, label: string, color: string, item: T): void {
  const g = map.get(key)
  if (g) g.items.push(item)
  else map.set(key, { key, label, color, items: [item] })
}

/** Turn an indicator payload into render-ready layers for the bars on the chart. */
export function buildOverlayModel(payload: IndicatorOutputPayload | null, index: BarIndex): OverlayModel {
  if (!payload || index.length === 0) return EMPTY_MODEL
  const o = payload.overlays

  const lines: LineLayer[] = o.lines.map((l) => ({
    id: l.id,
    name: l.name || l.id,
    color: l.color,
    lineWidth: l.lineWidth,
    lineStyle: l.lineStyle ?? 'solid',
    pane: l.pane || 'main',
    data: snapLine(l.data, index)
  }))

  const zones = new Map<string, Group<ZoneItem>>()
  for (const z of o.zones) {
    const label = z.label || z.id
    const key = groupLabel(label, z.id)
    addToGroup(zones, key, key, z.borderColor || z.fillColor, {
      id: z.id,
      label,
      startPos: index.position(z.startTime, 'start'),
      endPos: index.position(z.endTime, 'end'),
      top: Math.max(z.topPrice, z.bottomPrice),
      bottom: Math.min(z.topPrice, z.bottomPrice),
      fillColor: z.fillColor,
      borderColor: z.borderColor
    })
  }

  const levels = new Map<string, Group<LevelItem>>()
  for (const l of o.horizontal_levels) {
    const label = l.label || l.id
    const key = groupLabel(label, l.id)
    addToGroup(levels, key, key, l.color, {
      id: l.id,
      label,
      price: l.price,
      startPos: index.position(l.startTime, 'start'),
      endPos: l.endTime === null ? null : index.position(l.endTime, 'end'),
      color: l.color,
      lineStyle: l.lineStyle
    })
  }

  const markers = new Map<string, Group<MarkerItem>>()
  for (const m of o.markers) {
    const t = index.snap(m.time)
    if (t === null) continue
    const key = (m.text || '').trim() || 'markers'
    addToGroup(markers, key, key, m.color, {
      time: t, position: m.position, shape: m.shape, color: m.color, text: m.text
    })
  }

  return {
    lines,
    zones: [...zones.values()],
    levels: [...levels.values()],
    markers: [...markers.values()]
  }
}

// ---------------------------------------------------------------- legend

export interface LegendEntry {
  /** `line:<id>` | `zone:<group>` | `level:<group>` | `marker:<group>` | `trade:Backtest Trades` */
  key: string
  kind: LayerKind
  label: string
  color: string
  /** number of zones / levels / markers / points */
  count: number
  /** sub-pane name for lines (omitted for "main") */
  pane?: string
}

export const layerKey = (kind: LayerKind, id: string): string => `${kind}:${id}`

export function legendEntries(model: OverlayModel): LegendEntry[] {
  return [
    ...model.lines.map((l): LegendEntry => ({
      key: layerKey('line', l.id), kind: 'line', label: l.name, color: l.color, count: l.data.length,
      pane: l.pane === 'main' ? undefined : l.pane
    })),
    ...model.zones.map((g): LegendEntry => ({
      key: layerKey('zone', g.key), kind: 'zone', label: g.label, color: g.color, count: g.items.length
    })),
    ...model.levels.map((g): LegendEntry => ({
      key: layerKey('level', g.key), kind: 'level', label: g.label, color: g.color, count: g.items.length
    })),
    ...model.markers.map((g): LegendEntry => ({
      key: layerKey('marker', g.key), kind: 'marker', label: g.label, color: g.color, count: g.items.length
    }))
  ]
}
