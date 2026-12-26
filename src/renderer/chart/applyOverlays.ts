import { LineSeries, LineStyle, createSeriesMarkers } from 'lightweight-charts'
import type { MarkerItem, OverlayModel, LineLayer, LineStyleName } from './overlayModel'
import { layerKey } from './overlayModel'
import { withOpacity } from './color'
import { RayLevelPrimitive } from './primitives/RayLevelPrimitive'
import { ZoneBoxPrimitive, type LayerStyle } from './primitives/ZoneBoxPrimitive'
import { TradeOverlayPrimitive } from './primitives/TradeOverlayPrimitive'
import { TRADE_LAYER_KEY, tradeMarkers, type TradeItem, type TradeRenderOptions } from './tradeModel'

// ------------------------------------------------------------------ minimal chart surface
// (structural subsets of the lightweight-charts API: the real chart satisfies them, tests fake them)

export interface RangeLike {
  from: number
  to: number
}
export interface TimeScaleLike {
  getVisibleLogicalRange(): RangeLike | null
  setVisibleLogicalRange(range: RangeLike): void
  fitContent(): void
}
export interface PaneLike {
  paneIndex(): number
  setStretchFactor(factor: number): void
}
export interface SeriesLike {
  setData(data: unknown[]): void
  applyOptions(options: Record<string, unknown>): void
  attachPrimitive(primitive: unknown): void
  detachPrimitive(primitive: unknown): void
  getPane(): PaneLike
}
export interface ChartLike {
  timeScale(): TimeScaleLike
  addSeries(definition: unknown, options?: unknown, paneIndex?: number): SeriesLike
  removeSeries(series: SeriesLike): void
  panes(): PaneLike[]
  addPane(): PaneLike
}

export interface ResizableChart {
  resize(width: number, height: number): void
  timeScale(): TimeScaleLike
}
export interface MarkersPluginLike {
  setMarkers(markers: MarkerSpec[]): void
  detach(): void
}
export interface MarkerSpec {
  time: number
  position: MarkerItem['position']
  shape: MarkerItem['shape']
  color: string
  text: string
}

export type StyleLookup = (key: string) => LayerStyle
export const DEFAULT_STYLE: LayerStyle = { visible: true, opacity: 1 }

export const MAIN_PANE = 'main'
/** relative heights: main 1, each indicator pane 0.25 (~20% of the chart with one sub-pane) */
export const MAIN_STRETCH = 1
export const SUB_STRETCH = 0.25
/** overlays drawn at this fraction of their opacity while the latest run failed (last good output is kept) */
export const ERROR_DIM = 0.45

// ------------------------------------------------------------------ viewport preservation

/**
 * Run `apply` (which adds/removes series, panes, primitives ...) without moving the user's viewport:
 * the visible logical range is saved first and restored afterwards (synchronously, and once more on
 * the next frame if something — e.g. a pane being created — shifted it). `fitContent()` is NEVER called
 * on an overlay reload (spec section 5).
 */
export function preserveViewport(
  timeScale: TimeScaleLike,
  apply: () => void,
  schedule: (cb: () => void) => void = (cb) => requestAnimationFrame(() => cb()),
  /** false once someone else has deliberately moved the viewport: the deferred restore must then do nothing */
  stillCurrent: () => boolean = () => true
): void {
  const saved = timeScale.getVisibleLogicalRange()
  apply()
  if (!saved) return
  const keep: RangeLike = { from: saved.from, to: saved.to }
  timeScale.setVisibleLogicalRange(keep)
  schedule(() => {
    if (!stillCurrent()) return // e.g. the chart was recentered for new bars in the meantime
    const now = timeScale.getVisibleLogicalRange()
    if (!now || Math.abs(now.from - keep.from) > 1e-6 || Math.abs(now.to - keep.to) > 1e-6) {
      timeScale.setVisibleLogicalRange(keep)
    }
  })
}

/**
 * Resize the chart canvas when the terminal or a view switch changes the container.
 * The visible logical range is restored (same candles, same zoom) and `fitContent()` is never called.
 * A size under 2px is ignored so a momentary 0×0 layout cannot wipe the range.
 */
export function resizeChartPreservingRange(
  chart: ResizableChart,
  width: number,
  height: number,
  schedule: (cb: () => void) => void = (cb) => requestAnimationFrame(() => cb()),
  stillCurrent: () => boolean = () => true
): void {
  if (!(width >= 2) || !(height >= 2)) return
  preserveViewport(chart.timeScale(), () => chart.resize(Math.round(width), Math.round(height)), schedule, stillCurrent)
}

// ------------------------------------------------------------------ reconciler

const LINE_STYLE: Record<LineStyleName, number> = {
  solid: LineStyle.Solid,
  dashed: LineStyle.Dashed,
  dotted: LineStyle.Dotted
}

interface LineEntry {
  series: SeriesLike
  pane: string
  /** cheap fingerprint of the data last pushed to the series */
  dataSig: string
  layer: LineLayer
}

function dataSignature(l: LineLayer): string {
  const d = l.data
  let h = 0
  for (const p of d) h = (h * 31 + Math.round(p.value * 1e4)) | 0
  return `${d.length}:${d[0]?.time ?? 0}:${d[d.length - 1]?.time ?? 0}:${h}`
}

export interface OverlayDeps {
  schedule?: (cb: () => void) => void
  createMarkers?: (candles: SeriesLike) => MarkersPluginLike
}

/**
 * Owns every chart object created for indicator output and reconciles it in place on each new output:
 * line series are updated by id (data only when it changed), zone/level primitives by group key (one
 * primitive per group, many items each), markers through a single plugin. Stale layers are removed;
 * panes follow their lines (a pane disappears when its last series does). No full teardown -> no flicker.
 */
export class OverlayLayers {
  private lines = new Map<string, LineEntry>()
  private zones = new Map<string, ZoneBoxPrimitive>()
  private levels = new Map<string, RayLevelPrimitive>()
  private markers: MarkersPluginLike | null = null
  private trades: TradeOverlayPrimitive | null = null
  private tradeItems: readonly TradeItem[] = []
  private tradeOptions: TradeRenderOptions = { winColor: '#22c55e', lossColor: '#ef4444', showBoxes: true, selectedId: null }
  private model: OverlayModel | null = null
  private lookup: StyleLookup = () => DEFAULT_STYLE
  private dim = 1
  /** the trades fade independently of the indicator overlays: each follows its own run's success */
  private tradeDim = 1
  /** bumped whenever the viewport is (re)decided; a deferred restore from an older apply is then void */
  private viewportGen = 0

  constructor(
    private chart: ChartLike,
    private candles: SeriesLike,
    private deps: OverlayDeps = {}
  ) {}

  get lineIds(): string[] {
    return [...this.lines.keys()]
  }
  get zoneKeys(): string[] {
    return [...this.zones.keys()]
  }
  get levelKeys(): string[] {
    return [...this.levels.keys()]
  }

  apply(model: OverlayModel, lookup: StyleLookup, dim = 1): void {
    this.model = model
    this.lookup = lookup
    this.dim = dim
    const gen = ++this.viewportGen
    preserveViewport(
      this.chart.timeScale(),
      () => {
        this.reconcileLines(model.lines)
        this.reconcileZones(model)
        this.reconcileLevels(model)
        this.refreshMarkers()
        this.layoutPanes()
      },
      this.deps.schedule,
      () => gen === this.viewportGen
    )
  }

  /**
   * Call when the chart's viewport is deliberately changed by someone else (timeframe switch, dataset load):
   * a pending deferred restore from an earlier overlay apply would otherwise put the OLD range back.
   */
  cancelPendingRestore(): void {
    this.viewportGen++
  }

  /**
   * Empty every line series (the series objects stay; the next `apply` re-pushes their data).
   *
   * Must be called right BEFORE the candle series gets bars of a different timeframe: the time scale is the
   * union of all series' timestamps, so line series still holding the old timeframe's times would double the
   * logical index space while the viewport is being set, and the chart later clamps that range to the last
   * bars (empty chart). Lines are re-snapped to the new bars by the next `apply`.
   */
  clearLineData(): void {
    for (const e of this.lines.values()) {
      if (e.dataSig !== '') {
        e.series.setData([])
        e.dataSig = ''
      }
    }
  }

  /**
   * Trades of the last backtest: one primitive for all of them (boxes + connectors) plus entry/exit markers merged into
   * the marker plugin. The viewport is preserved exactly like for indicator output.
   */
  setTrades(items: readonly TradeItem[], options: TradeRenderOptions, lookup: StyleLookup, dim = 1): void {
    this.lookup = lookup
    this.tradeDim = dim
    this.tradeItems = items
    this.tradeOptions = options
    const gen = ++this.viewportGen
    preserveViewport(
      this.chart.timeScale(),
      () => {
        if (!this.trades) {
          this.trades = new TradeOverlayPrimitive()
          this.candles.attachPrimitive(this.trades)
        }
        this.trades.setItems(items)
        this.trades.setOptions(options)
        this.trades.setStyle(this.tradeScaled())
        this.refreshMarkers()
      },
      this.deps.schedule,
      () => gen === this.viewportGen
    )
  }

  /** Selection / colours / box toggle changed: no data work, no viewport movement. */
  setTradeOptions(options: TradeRenderOptions): void {
    this.tradeOptions = options
    this.trades?.setOptions(options)
    this.refreshMarkers()
  }

  /** Boxes / rays / trades the last paint actually put on screen (after clipping to the pane). */
  drawnCounts(): { zones: number; levels: number; trades: number; tradeBoxes: number } {
    let zones = 0
    let levels = 0
    for (const p of this.zones.values()) zones += p.drawn
    for (const p of this.levels.values()) levels += p.drawn
    return { zones, levels, trades: this.trades?.drawn ?? 0, tradeBoxes: this.trades?.boxesDrawn ?? 0 }
  }

  /** Visibility / opacity changes only: no data work, no viewport movement. */
  restyle(lookup: StyleLookup, dim = this.dim, tradeDim = this.tradeDim): void {
    this.lookup = lookup
    this.dim = dim
    this.tradeDim = tradeDim
    for (const [id, e] of this.lines) e.series.applyOptions(this.lineOptions(e.layer, this.style('line', id)))
    for (const [key, p] of this.zones) p.setStyle(this.scaled(this.style('zone', key)))
    for (const [key, p] of this.levels) p.setStyle(this.scaled(this.style('level', key)))
    this.trades?.setStyle(this.tradeScaled())
    this.refreshMarkers()
  }

  dispose(): void {
    for (const e of this.lines.values()) this.chart.removeSeries(e.series)
    this.lines.clear()
    for (const p of this.zones.values()) this.candles.detachPrimitive(p)
    this.zones.clear()
    for (const p of this.levels.values()) this.candles.detachPrimitive(p)
    this.levels.clear()
    if (this.trades) this.candles.detachPrimitive(this.trades)
    this.trades = null
    this.markers?.detach()
    this.markers = null
  }

  // ---- internals

  private style(kind: 'line' | 'zone' | 'level' | 'marker', id: string): LayerStyle {
    return this.lookup(layerKey(kind, id))
  }
  private scaled(s: LayerStyle): LayerStyle {
    return { visible: s.visible, opacity: s.opacity * this.dim }
  }
  private tradeScaled(): LayerStyle {
    const s = this.lookup(TRADE_LAYER_KEY)
    return { visible: s.visible, opacity: s.opacity * this.tradeDim }
  }

  private lineOptions(l: LineLayer, s: LayerStyle): Record<string, unknown> {
    return {
      color: withOpacity(l.color, s.opacity * this.dim),
      lineWidth: l.lineWidth,
      lineStyle: LINE_STYLE[l.lineStyle],
      visible: s.visible,
      title: '',
      priceLineVisible: false,
      lastValueVisible: l.pane === MAIN_PANE ? false : true,
      crosshairMarkerVisible: false
    }
  }

  /** pane index for a pane name, creating the pane if no live series uses it yet */
  private paneIndex(name: string): number {
    if (name === MAIN_PANE) return 0
    for (const e of this.lines.values()) if (e.pane === name) return e.series.getPane().paneIndex()
    return this.chart.addPane().paneIndex()
  }

  private reconcileLines(layers: LineLayer[]): void {
    const wanted = new Set(layers.map((l) => l.id))
    // 1. remove stale series first: their panes vanish with them, indices shift before we look any up
    for (const [id, e] of [...this.lines]) {
      const next = layers.find((l) => l.id === id)
      if (!wanted.has(id) || (next && next.pane !== e.pane)) {
        this.chart.removeSeries(e.series)
        this.lines.delete(id)
      }
    }
    // 2. update in place / create
    for (const l of layers) {
      const style = this.style('line', l.id)
      let e = this.lines.get(l.id)
      if (!e) {
        const series = this.chart.addSeries(LineSeries, this.lineOptions(l, style), this.paneIndex(l.pane))
        e = { series, pane: l.pane, dataSig: '', layer: l }
        this.lines.set(l.id, e)
      } else {
        e.layer = l
        e.series.applyOptions(this.lineOptions(l, style))
      }
      const sig = dataSignature(l)
      if (sig !== e.dataSig) {
        e.series.setData(l.data)
        e.dataSig = sig
      }
    }
  }

  private reconcileGroups<P extends ZoneBoxPrimitive | RayLevelPrimitive, T>(
    existing: Map<string, P>,
    groups: { key: string; items: T[] }[],
    make: () => P,
    kind: 'zone' | 'level',
    setItems: (p: P, items: T[]) => void
  ): void {
    const wanted = new Set(groups.map((g) => g.key))
    for (const [key, p] of [...existing]) {
      if (!wanted.has(key)) {
        this.candles.detachPrimitive(p)
        existing.delete(key)
      }
    }
    for (const g of groups) {
      let p = existing.get(g.key)
      if (!p) {
        p = make()
        existing.set(g.key, p)
        this.candles.attachPrimitive(p)
      }
      setItems(p, g.items)
      p.setStyle(this.scaled(this.style(kind, g.key)))
    }
  }

  private reconcileZones(model: OverlayModel): void {
    this.reconcileGroups(this.zones, model.zones, () => new ZoneBoxPrimitive(), 'zone', (p, items) => p.setItems(items))
  }

  private reconcileLevels(model: OverlayModel): void {
    this.reconcileGroups(this.levels, model.levels, () => new RayLevelPrimitive(), 'level', (p, items) => p.setItems(items))
  }

  /** markers of all visible groups, time-sorted, colors scaled by the group's opacity */
  private refreshMarkers(): void {
    const model = this.model
    if (!model && this.tradeItems.length === 0 && !this.markers) return
    const specs: MarkerSpec[] = []
    for (const g of model?.markers ?? []) {
      const s = this.style('marker', g.key)
      if (!s.visible) continue
      for (const m of g.items) {
        specs.push({ time: m.time, position: m.position, shape: m.shape, color: withOpacity(m.color, s.opacity * this.dim), text: m.text })
      }
    }
    const ts = this.tradeScaled()
    if (ts.visible && this.tradeItems.length > 0) specs.push(...tradeMarkers(this.tradeItems, this.tradeOptions, ts.opacity))
    specs.sort((a, b) => a.time - b.time)
    if (!this.markers) {
      const make = this.deps.createMarkers ?? defaultCreateMarkers
      this.markers = make(this.candles)
    }
    this.markers.setMarkers(specs)
  }

  private layoutPanes(): void {
    const panes = this.chart.panes()
    if (panes.length <= 1) return
    panes.forEach((p, i) => p.setStretchFactor(i === 0 ? MAIN_STRETCH : SUB_STRETCH))
  }
}

function defaultCreateMarkers(candles: SeriesLike): MarkersPluginLike {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return createSeriesMarkers(candles as any, []) as unknown as MarkersPluginLike
}
