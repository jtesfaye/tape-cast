import type { TradeItem, TradeRenderOptions } from '../tradeModel'
import { tradeColor } from '../tradeModel'
import { withOpacity } from '../color'
import type { BitmapScope, Projector } from './draw'

/** Visible logical range, used to skip trades that are fully off-screen (thousands of trades stay cheap). */
export interface VisibleRange {
  from: number
  to: number
}

const BOX_FILL_ALPHA = 0.14
const BOX_BORDER_ALPHA = 0.55

/**
 * Risk/reward boxes (behind the candles): for each trade with a take profit / stop loss, a translucent box from the
 * entry price to the target (win colour) and one from the entry price to the stop (loss colour), spanning the bars
 * entry..exit. Crisp 1 device px borders as filled rects; returns how many boxes were painted.
 */
export function drawTradeBoxes(
  scope: BitmapScope,
  items: readonly TradeItem[],
  p: Projector,
  o: TradeRenderOptions,
  opacity: number,
  vis: VisibleRange | null
): number {
  const { context: ctx, horizontalPixelRatio: hpr, verticalPixelRatio: vpr, mediaSize } = scope
  const W = mediaSize.width
  const H = mediaSize.height
  const lwH = Math.max(1, Math.round(hpr))
  const lwV = Math.max(1, Math.round(vpr))
  let painted = 0
  ctx.save()
  ctx.globalAlpha = opacity
  for (const t of items) {
    if (vis && (t.exitPos < vis.from - 1 || t.entryPos > vis.to + 1)) continue
    const xa = p.x(t.entryPos - 0.5)
    const xb = p.x(t.exitPos + 0.5)
    const yEntry = p.y(t.entryPrice)
    if (xa === null || xb === null || yEntry === null) continue
    const boxes: [number | null, string][] = [
      [t.takeProfit, o.winColor],
      [t.stopLoss, o.lossColor]
    ]
    for (const [level, color] of boxes) {
      if (level === null) continue
      const yl = p.y(level)
      if (yl === null) continue
      const left = Math.min(xa, xb)
      const right = Math.max(xa, xb)
      const top = Math.min(yEntry, yl)
      const bottom = Math.max(yEntry, yl)
      if (right <= 0 || left >= W || bottom < 0 || top > H) continue
      const L = Math.round(Math.max(0, left) * hpr)
      const R = Math.round(Math.min(W, right) * hpr)
      const T = Math.round(Math.max(0, top) * vpr)
      const B = Math.max(Math.round(Math.min(H, bottom) * vpr), T + 1)
      if (R <= L) continue
      ctx.fillStyle = withOpacity(color, BOX_FILL_ALPHA)
      ctx.fillRect(L, T, R - L, B - T)
      ctx.fillStyle = withOpacity(color, BOX_BORDER_ALPHA)
      if (top >= 0) ctx.fillRect(L, T, R - L, lwV)
      if (bottom <= H) ctx.fillRect(L, B - lwV, R - L, lwV)
      if (left >= 0) ctx.fillRect(L, T, lwH, B - T)
      if (right <= W) ctx.fillRect(R - lwH, T, lwH, B - T)
      painted++
    }
  }
  ctx.restore()
  return painted
}

/**
 * Dashed connectors entry -> exit coloured by P/L (above the candles), small entry/exit dots, and a bright outline
 * + solid connector for the selected trade. Returns the number of connectors painted.
 */
export function drawTradeLines(
  scope: BitmapScope,
  items: readonly TradeItem[],
  p: Projector,
  o: TradeRenderOptions,
  opacity: number,
  vis: VisibleRange | null
): number {
  const { context: ctx, horizontalPixelRatio: hpr, verticalPixelRatio: vpr, mediaSize } = scope
  const W = mediaSize.width
  const lw = Math.max(1, Math.round(1.25 * Math.min(hpr, vpr)))
  let painted = 0
  let selected: TradeItem | null = null
  ctx.save()
  ctx.globalAlpha = opacity
  ctx.lineWidth = lw
  ctx.lineCap = 'butt'
  for (const t of items) {
    if (t.id === o.selectedId) selected = t
    if (vis && (t.exitPos < vis.from - 1 || t.entryPos > vis.to + 1)) continue
    const xa = p.x(t.entryPos)
    const xb = p.x(t.exitPos)
    const ya = p.y(t.entryPrice)
    const yb = p.y(t.exitPrice)
    if (xa === null || xb === null || ya === null || yb === null) continue
    if (Math.max(xa, xb) < 0 || Math.min(xa, xb) > W) continue
    const color = tradeColor(t, o)
    ctx.strokeStyle = color
    ctx.fillStyle = color
    ctx.setLineDash([5 * hpr, 4 * hpr])
    ctx.beginPath()
    ctx.moveTo(Math.round(xa * hpr) + 0.5, Math.round(ya * vpr) + 0.5)
    ctx.lineTo(Math.round(xb * hpr) + 0.5, Math.round(yb * vpr) + 0.5)
    ctx.stroke()
    ctx.setLineDash([])
    const r = Math.max(2, 2.5 * hpr)
    for (const [x, y] of [[xa, ya], [xb, yb]] as const) {
      ctx.beginPath()
      ctx.arc(x * hpr, y * vpr, r, 0, Math.PI * 2)
      ctx.fill()
    }
    painted++
  }
  if (selected) drawSelection(scope, selected, p, o)
  ctx.restore()
  return painted
}

function drawSelection(scope: BitmapScope, t: TradeItem, p: Projector, o: TradeRenderOptions): void {
  const { context: ctx, horizontalPixelRatio: hpr, verticalPixelRatio: vpr } = scope
  const xa = p.x(t.entryPos - 0.5)
  const xb = p.x(t.exitPos + 0.5)
  const levels = [t.entryPrice, t.exitPrice, t.stopLoss, t.takeProfit].filter((v): v is number => v !== null)
  const ys = levels.map((v) => p.y(v)).filter((v): v is number => v !== null)
  if (xa === null || xb === null || ys.length === 0) return
  const pad = 4
  const L = Math.round(Math.min(xa, xb) * hpr - pad * hpr)
  const R = Math.round(Math.max(xa, xb) * hpr + pad * hpr)
  const T = Math.round(Math.min(...ys) * vpr - pad * vpr)
  const B = Math.round(Math.max(...ys) * vpr + pad * vpr)
  const lw = Math.max(1, Math.round(1.5 * Math.min(hpr, vpr)))
  ctx.globalAlpha = 1
  ctx.fillStyle = withOpacity(tradeColor(t, o), 0.08)
  ctx.fillRect(L, T, R - L, B - T)
  ctx.strokeStyle = '#f5c542'
  ctx.lineWidth = lw
  ctx.setLineDash([])
  ctx.strokeRect(L + lw / 2, T + lw / 2, R - L - lw, B - T - lw)
}
