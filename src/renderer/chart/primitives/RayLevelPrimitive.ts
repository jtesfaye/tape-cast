import type {
  IChartApi,
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesApi,
  ISeriesPrimitive,
  ISeriesPrimitiveAxisView,
  Logical,
  SeriesAttachedParameter,
  SeriesType,
  Time
} from 'lightweight-charts'
import type { LevelItem } from '../overlayModel'
import { contrastText } from '../color'
import { drawRays, type Projector } from './draw'
import { logicalToX } from './project'
import type { LayerStyle } from './ZoneBoxPrimitive'

/** Price-axis pill for one level; position/visibility are refreshed in `updateAllViews`. */
class LevelAxisView implements ISeriesPrimitiveAxisView {
  y = -1000
  shown = false
  text_ = ''
  constructor(private item: LevelItem) {}
  update(y: number | null, shown: boolean, text: string): void {
    this.y = y ?? -1000
    this.shown = shown && y !== null
    this.text_ = text
  }
  coordinate(): number {
    return this.y
  }
  text(): string {
    return this.text_
  }
  textColor(): string {
    return contrastText(this.item.color)
  }
  backColor(): string {
    return this.item.color
  }
  visible(): boolean {
    return this.shown
  }
  tickVisible(): boolean {
    return this.shown
  }
}

/**
 * One instance per level *layer* (group): draws all its horizontal rays in one renderer and puts a colored
 * price pill on the right axis for every level that is currently in view.
 */
export class RayLevelPrimitive implements ISeriesPrimitive<Time> {
  private chart: IChartApi | null = null
  private series: ISeriesApi<SeriesType> | null = null
  private requestUpdate: (() => void) | null = null
  private items: readonly LevelItem[] = []
  private axis: LevelAxisView[] = []
  private style: LayerStyle = { visible: true, opacity: 1 }
  /** rays actually painted by the last draw (after clipping) */
  drawn = 0
  private readonly views: readonly IPrimitivePaneView[]

  constructor() {
    const renderer: IPrimitivePaneRenderer = {
      draw: (target) => {
        const chart = this.chart
        const series = this.series
        if (!chart || !series || !this.style.visible || this.style.opacity <= 0 || this.items.length === 0) {
          this.drawn = 0
          return
        }
        const ts = chart.timeScale()
        const p: Projector = {
          x: (pos) => logicalToX({ logicalToCoordinate: (l) => ts.logicalToCoordinate(l as Logical) }, pos),
          y: (price) => series.priceToCoordinate(price)
        }
        target.useBitmapCoordinateSpace((scope) => {
          this.drawn = drawRays(scope, this.items, p, this.style.opacity)
        })
      }
    }
    this.views = [{ zOrder: () => 'normal', renderer: () => renderer }]
  }

  attached(param: SeriesAttachedParameter<Time>): void {
    this.chart = param.chart as IChartApi
    this.series = param.series
    this.requestUpdate = param.requestUpdate
    param.requestUpdate()
  }

  detached(): void {
    this.chart = null
    this.series = null
    this.requestUpdate = null
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return this.views
  }

  /** The array identity changes only when the set of levels changes (the library caches by reference). */
  priceAxisViews(): readonly ISeriesPrimitiveAxisView[] {
    return this.axis
  }

  /** Called by the chart whenever the viewport changed: refresh the axis pills. */
  updateAllViews(): void {
    const chart = this.chart
    const series = this.series
    if (!chart || !series) return
    const visibleRange = chart.timeScale().getVisibleLogicalRange()
    const height = series.getPane().getHeight()
    const fmt = series.priceFormatter()
    this.items.forEach((item, i) => {
      const view = this.axis[i]
      if (!view) return
      const y = series.priceToCoordinate(item.price)
      let inView = this.style.visible && y !== null && y >= 0 && y <= height
      if (inView && visibleRange) {
        // only levels that intersect the visible time range get a pill (200 old levels must not clutter the axis)
        inView = item.startPos <= visibleRange.to && (item.endPos === null || item.endPos >= visibleRange.from)
      }
      view.update(y, inView, fmt.format(item.price))
    })
  }

  setItems(items: readonly LevelItem[]): void {
    this.items = items
    this.axis = items.map((it) => new LevelAxisView(it)) // new array: the set of levels changed
    this.requestUpdate?.()
  }

  setStyle(style: LayerStyle): void {
    if (style.visible === this.style.visible && style.opacity === this.style.opacity) return
    this.style = style
    this.requestUpdate?.()
  }

  get count(): number {
    return this.items.length
  }

  get currentStyle(): LayerStyle {
    return this.style
  }
}
