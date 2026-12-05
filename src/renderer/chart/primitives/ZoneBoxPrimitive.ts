import type {
  IChartApi,
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesApi,
  ISeriesPrimitive,
  Logical,
  SeriesAttachedParameter,
  SeriesType,
  Time
} from 'lightweight-charts'
import type { ZoneItem } from '../overlayModel'
import { drawZones, type Projector } from './draw'
import { logicalToX } from './project'

export interface LayerStyle {
  visible: boolean
  /** 0..1, multiplied into the colors' own alpha */
  opacity: number
}

/**
 * One instance per zone *layer* (group), holding all its zones: a single pane view / renderer draws them all.
 * Zones are positioned in logical coordinates (see BarIndex), so they work on any timeframe and off-screen.
 */
export class ZoneBoxPrimitive implements ISeriesPrimitive<Time> {
  private chart: IChartApi | null = null
  private series: ISeriesApi<SeriesType> | null = null
  private requestUpdate: (() => void) | null = null
  private items: readonly ZoneItem[] = []
  private style: LayerStyle = { visible: true, opacity: 1 }
  /** boxes actually painted by the last draw (after clipping): lets tests prove something is on screen */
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
          this.drawn = drawZones(scope, this.items, p, this.style.opacity)
        })
      }
    }
    // zones sit *behind* the candles so price action stays readable
    this.views = [{ zOrder: () => 'bottom', renderer: () => renderer }]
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

  setItems(items: readonly ZoneItem[]): void {
    this.items = items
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
