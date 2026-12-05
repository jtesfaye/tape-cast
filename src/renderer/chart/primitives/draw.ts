import type { LevelItem, LineStyleName, ZoneItem } from '../overlayModel'

/** Converts logical positions / prices to media (CSS-pixel) coordinates inside the pane; null = not available. */
export interface Projector {
  x(logical: number): number | null
  y(price: number): number | null
}

/** What `target.useBitmapCoordinateSpace` hands us (structurally typed so tests can fake it). */
export interface BitmapScope {
  context: CanvasRenderingContext2D
  horizontalPixelRatio: number
  verticalPixelRatio: number
  mediaSize: { width: number; height: number }
}

export const FONT = '-apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", sans-serif'
const LABEL_PX = 11

/** Dash pattern in bitmap pixels for a line style (CSS-pixel pattern x ratio). */
export function dashPattern(style: LineStyleName, ratio: number): number[] {
  if (style === 'dashed') return [6 * ratio, 4 * ratio]
  if (style === 'dotted') return [1.5 * ratio, 3 * ratio]
  return []
}

/**
 * Translucent boxes with an optional crisp border and a corner label.
 * Borders are drawn as filled bitmap rects (always exactly 1 device px thick, no anti-aliasing);
 * edges that are clipped by the pane (box continues off-screen) get no border.
 */
export function drawZones(scope: BitmapScope, items: readonly ZoneItem[], p: Projector, opacity: number): number {
  const { context: ctx, horizontalPixelRatio: hpr, verticalPixelRatio: vpr, mediaSize } = scope
  const W = mediaSize.width
  const H = mediaSize.height
  const lwH = Math.max(1, Math.round(hpr)) // vertical edges
  const lwV = Math.max(1, Math.round(vpr)) // horizontal edges
  ctx.save()
  ctx.globalAlpha = opacity
  ctx.font = `${LABEL_PX * vpr}px ${FONT}`
  ctx.textBaseline = 'top'
  let painted = 0
  for (const z of items) {
    const xa = p.x(z.startPos)
    const xb = p.x(z.endPos)
    const ya = p.y(z.top)
    const yb = p.y(z.bottom)
    if (xa === null || xb === null || ya === null || yb === null) continue
    const left = Math.min(xa, xb)
    const right = Math.max(xa, xb)
    const top = Math.min(ya, yb)
    const bottom = Math.max(ya, yb)
    if (right <= 0 || left >= W || bottom < 0 || top > H) continue // fully off-screen
    const clipL = left < 0
    const clipR = right > W
    const clipT = top < 0
    const clipB = bottom > H
    const L = Math.round(Math.max(0, left) * hpr)
    const R = Math.round(Math.min(W, right) * hpr)
    const T = Math.round(Math.max(0, top) * vpr)
    let B = Math.round(Math.min(H, bottom) * vpr)
    if (R <= L) continue
    if (B <= T) B = T + 1
    ctx.fillStyle = z.fillColor
    ctx.fillRect(L, T, R - L, B - T)
    painted++
    if (z.borderColor) {
      ctx.fillStyle = z.borderColor
      if (!clipT) ctx.fillRect(L, T, R - L, lwV)
      if (!clipB) ctx.fillRect(L, B - lwV, R - L, lwV)
      if (!clipL) ctx.fillRect(L, T, lwH, B - T)
      if (!clipR) ctx.fillRect(R - lwH, T, lwH, B - T)
    }
    // corner label (top-left, inside); sticks to the pane edge when the box starts off-screen
    if (z.label) {
      const textW = ctx.measureText(z.label).width
      const boxW = R - L
      const boxH = B - T
      if (boxW >= textW + 10 * hpr && boxH >= (LABEL_PX + 5) * vpr) {
        ctx.fillStyle = z.borderColor || z.fillColor
        ctx.fillText(z.label, L + 4 * hpr + (clipL ? 0 : lwH), T + 3 * vpr + (clipT ? 0 : lwV))
      }
    }
  }
  ctx.restore()
  return painted
}

/**
 * Horizontal rays from a start to an end (or the pane's right edge when `endPos` is null), 1 device px thick,
 * with a text label near the right end of the visible part.
 */
export function drawRays(scope: BitmapScope, items: readonly LevelItem[], p: Projector, opacity: number): number {
  const { context: ctx, horizontalPixelRatio: hpr, verticalPixelRatio: vpr, mediaSize } = scope
  const W = mediaSize.width
  const H = mediaSize.height
  const lw = Math.max(1, Math.round(vpr))
  ctx.save()
  ctx.globalAlpha = opacity
  ctx.font = `${LABEL_PX * vpr}px ${FONT}`
  ctx.textBaseline = 'bottom'
  ctx.textAlign = 'right'
  ctx.lineWidth = lw
  let painted = 0
  for (const l of items) {
    const y = p.y(l.price)
    const xa = p.x(l.startPos)
    const xb = l.endPos === null ? W : p.x(l.endPos)
    if (y === null || xa === null || xb === null) continue
    if (y < -1 || y > H + 1) continue
    const left = Math.min(xa, xb)
    const right = Math.max(xa, xb)
    if (right <= 0 || left >= W) continue
    const L = Math.round(Math.max(0, left) * hpr)
    const R = Math.round(Math.min(W, right) * hpr)
    if (R <= L) continue
    const yy = Math.round(y * vpr) + (lw % 2 ? 0.5 : 0) // centre the stroke on a device pixel
    ctx.strokeStyle = l.color
    ctx.setLineDash(dashPattern(l.lineStyle, hpr))
    ctx.beginPath()
    ctx.moveTo(L, yy)
    ctx.lineTo(R, yy)
    ctx.stroke()
    painted++
    if (l.label) {
      const textW = ctx.measureText(l.label).width
      if (R - L >= textW + 14 * hpr) {
        ctx.fillStyle = l.color
        ctx.setLineDash([])
        ctx.fillText(l.label, R - 6 * hpr, yy - 3 * vpr)
      }
    }
  }
  ctx.setLineDash([])
  ctx.restore()
  return painted
}
