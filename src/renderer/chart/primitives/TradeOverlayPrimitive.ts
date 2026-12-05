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
import type { TradeItem, TradeRenderOptions } from '../tradeModel'
import type { Projector } from './draw'
import { drawTradeBoxes, drawTradeLines } from './drawTrades'
import type { LayerStyle } from './ZoneBoxPrimitive'
import { logicalToX } from './project'

/**
 * ONE instance for all trades of a backtest: risk/reward boxes behind the candles, dashed entry->exit connectors
 * (and the selected-trade outline) above them. Positions are logical (bar index) coordinates, so the overlay is
 * correct on any timeframe and when scrolled/zoomed. Entry/exit arrows are NOT drawn here: they go through the
 * series-markers plugin together with the indicator markers (see OverlayLayers).
 */
export class TradeOverlayPrimitive implements ISeriesPrimitive<Time> {
  private chart: IChartApi | null = null
  private series: ISeriesApi<SeriesType> | null = null
  private requestUpdate: (() => void) | null = null
  private items: readonly TradeItem[] = []
  private style: LayerStyle = { visible: true, opacity: 1 }
  private options: TradeRenderOptions = { winColor: '#22c55e', lossColor: '#ef4444', showBoxes: true, selectedId: null }
  /** trades whose connector the last paint put on screen (smoke / tests) */
  drawn = 0
  boxesDrawn = 0
  private readonly views: readonly IPrimitivePaneView[]

  constructor() {
    const paint = (kind: 'boxes' | 'lines'): IPrimitivePaneRenderer => ({
      draw: (target) => {
        const chart = this.chart
        const series = this.series
        const idle = !chart || !series || !this.style.visible || this.style.opacity <= 0 || this.items.length === 0
        if (idle || (kind === 'boxes' && !this.options.showBoxes)) {
          if (kind === 'lines') this.drawn = 0
          else this.boxesDrawn = 0
          return
        }
        const ts = chart.timeScale()
        const p: Projector = {
          x: (pos) => logicalToX({ logicalToCoordinate: (l) => ts.logicalToCoordinate(l as Logical) }, pos),
          y: (price) => series.priceToCoordinate(price)
        }
        const vis = ts.getVisibleLogicalRange()
        target.useBitmapCoordinateSpace((scope) => {
          if (kind === 'boxes') this.boxesDrawn = drawTradeBoxes(scope, this.items, p, this.options, this.style.opacity, vis)
          else this.drawn = drawTradeLines(scope, this.items, p, this.options, this.style.opacity, vis)
        })
      }
    })
    this.views = [
      { zOrder: () => 'bottom', renderer: () => paint('boxes') },
      { zOrder: () => 'top', renderer: () => paint('lines') }
    ]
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

  setItems(items: readonly TradeItem[]): void {
    this.items = items
    this.requestUpdate?.()
  }

  setOptions(o: TradeRenderOptions): void {
    this.options = o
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
}
