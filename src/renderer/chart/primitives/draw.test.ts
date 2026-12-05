import { describe, expect, it } from 'vitest'
import type { LevelItem, ZoneItem } from '../overlayModel'
import { dashPattern, drawRays, drawZones, type BitmapScope, type Projector } from './draw'

type Op = { op: string; args: unknown[]; fill?: string; stroke?: string; alpha: number; dash?: number[] }

/** Recording stand-in for CanvasRenderingContext2D (text is 6 css-px-per-char wide). */
function fakeScope(over: Partial<Pick<BitmapScope, 'horizontalPixelRatio' | 'verticalPixelRatio'>> & { w?: number; h?: number } = {}) {
  const ops: Op[] = []
  const state: Record<string, unknown> = { globalAlpha: 1, fillStyle: '', strokeStyle: '', lineWidth: 1 }
  const stack: Record<string, unknown>[] = []
  let dash: number[] = []
  const hpr = over.horizontalPixelRatio ?? 1
  const rec = (op: string, args: unknown[]) =>
    ops.push({ op, args, fill: state.fillStyle as string, stroke: state.strokeStyle as string, alpha: state.globalAlpha as number, dash: [...dash] })
  const ctx = new Proxy(
    {
      save: () => stack.push({ ...state }),
      restore: () => Object.assign(state, stack.pop()),
      fillRect: (...a: unknown[]) => rec('fillRect', a),
      fillText: (...a: unknown[]) => rec('fillText', a),
      beginPath: () => rec('beginPath', []),
      moveTo: (...a: unknown[]) => rec('moveTo', a),
      lineTo: (...a: unknown[]) => rec('lineTo', a),
      stroke: () => rec('stroke', []),
      setLineDash: (d: number[]) => (dash = d),
      measureText: (t: string) => ({ width: t.length * 6 * hpr })
    } as Record<string, unknown>,
    {
      get: (t, k: string) => (k in t ? t[k] : state[k]),
      set: (_t, k: string, v) => ((state[k] = v), true)
    }
  )
  const scope: BitmapScope = {
    context: ctx as unknown as CanvasRenderingContext2D,
    horizontalPixelRatio: hpr,
    verticalPixelRatio: over.verticalPixelRatio ?? 1,
    mediaSize: { width: over.w ?? 400, height: over.h ?? 300 }
  }
  return { scope, ops, state }
}

// x(pos) = 10 px per bar, y(price) = 300 - price
const proj: Projector = { x: (p) => p * 10, y: (price) => 300 - price }

const zone = (over: Partial<ZoneItem> = {}): ZoneItem => ({
  id: 'z', label: 'Bullish FVG', startPos: 10, endPos: 30, top: 200, bottom: 100,
  fillColor: 'rgba(0,255,0,0.2)', borderColor: 'rgba(0,255,0,0.6)', ...over
})
const ray = (over: Partial<LevelItem> = {}): LevelItem => ({
  id: 'r', label: 'Asia High', price: 150, startPos: 5, endPos: 20, color: '#f59e0b', lineStyle: 'solid', ...over
})

describe('drawZones', () => {
  it('fills the box and draws a 1 device-pixel border (bitmap coordinates, dpr 2)', () => {
    const { scope, ops } = fakeScope({ horizontalPixelRatio: 2, verticalPixelRatio: 2 })
    drawZones(scope, [zone()], proj, 1)
    const rects = ops.filter((o) => o.op === 'fillRect')
    // box: x 100..300 css, y 100..200 css  ->  bitmap 200..600 x 200..400
    expect(rects[0].args).toEqual([200, 200, 400, 200])
    expect(rects[0].fill).toBe('rgba(0,255,0,0.2)')
    const borders = rects.slice(1)
    expect(borders.map((b) => b.fill)).toEqual(Array(4).fill('rgba(0,255,0,0.6)'))
    expect(borders.map((b) => b.args)).toEqual([
      [200, 200, 400, 2], // top    (2 bitmap px = 1 css px at dpr 2)
      [200, 398, 400, 2], // bottom
      [200, 200, 2, 200], // left
      [598, 200, 2, 200] //  right
    ])
  })

  it('clips to the pane and omits the border on clipped sides; label sticks to the pane edge', () => {
    const { scope, ops } = fakeScope()
    drawZones(scope, [zone({ startPos: -50, endPos: 60 })], proj, 1) // x -500 .. 600 on a 400 px pane
    const rects = ops.filter((o) => o.op === 'fillRect')
    expect(rects[0].args).toEqual([0, 100, 400, 100])
    expect(rects).toHaveLength(3) // fill + top + bottom only
    const label = ops.find((o) => o.op === 'fillText')!
    expect(label.args[0]).toBe('Bullish FVG')
    expect(label.args[1]).toBe(4) // 4 px inside the pane's left edge, not at x = -500
  })

  it('skips boxes that are fully off-screen horizontally or vertically', () => {
    const { scope, ops } = fakeScope()
    drawZones(scope, [zone({ startPos: -30, endPos: -5 }), zone({ startPos: 50, endPos: 60 }), zone({ top: 700, bottom: 650 })], proj, 1)
    expect(ops.filter((o) => o.op === 'fillRect')).toHaveLength(0)
  })

  it('works when only the start is off-screen on the left (zone started long ago)', () => {
    const { scope, ops } = fakeScope()
    drawZones(scope, [zone({ startPos: -10000, endPos: 10 })], proj, 1)
    const fill = ops.find((o) => o.op === 'fillRect')!
    expect(fill.args).toEqual([0, 100, 100, 100])
  })

  it('draws the label only when the box is big enough', () => {
    const big = fakeScope()
    drawZones(big.scope, [zone()], proj, 1)
    expect(big.ops.some((o) => o.op === 'fillText')).toBe(true)
    const narrow = fakeScope()
    drawZones(narrow.scope, [zone({ startPos: 10, endPos: 12 })], proj, 1) // 20 px wide < label
    expect(narrow.ops.some((o) => o.op === 'fillText')).toBe(false)
    const flat = fakeScope()
    drawZones(flat.scope, [zone({ top: 105, bottom: 100 })], proj, 1) // 5 px tall
    expect(flat.ops.some((o) => o.op === 'fillText')).toBe(false)
    expect(flat.ops.filter((o) => o.op === 'fillRect').length).toBeGreaterThan(0)
  })

  it('applies layer opacity through globalAlpha and restores the context state', () => {
    const { scope, ops, state } = fakeScope()
    drawZones(scope, [zone()], proj, 0.4)
    expect(ops.every((o) => o.alpha === 0.4)).toBe(true)
    expect(state.globalAlpha).toBe(1)
  })

  it('skips items the projector cannot place (scale not ready)', () => {
    const { scope, ops } = fakeScope()
    drawZones(scope, [zone()], { x: () => null, y: () => 10 }, 1)
    expect(ops).toHaveLength(0)
  })

  it('a zero-height zone is still visible (min 1 px)', () => {
    const { scope, ops } = fakeScope()
    drawZones(scope, [zone({ top: 100, bottom: 100 })], proj, 1)
    expect(ops.find((o) => o.op === 'fillRect')!.args[3]).toBeGreaterThanOrEqual(1)
  })
})

describe('drawRays', () => {
  it('draws a 1 px line from start to end, centred on a device pixel (odd width)', () => {
    const { scope, ops } = fakeScope()
    drawRays(scope, [ray()], proj, 1) // x 50..200, y = 150
    const mv = ops.find((o) => o.op === 'moveTo')!
    const ln = ops.find((o) => o.op === 'lineTo')!
    expect(mv.args).toEqual([50, 150.5])
    expect(ln.args).toEqual([200, 150.5])
    expect(ops.find((o) => o.op === 'stroke')!.stroke).toBe('#f59e0b')
  })

  it('endTime null: the ray extends to the pane right edge', () => {
    const { scope, ops } = fakeScope()
    drawRays(scope, [ray({ endPos: null })], proj, 1)
    expect(ops.find((o) => o.op === 'lineTo')!.args[0]).toBe(400)
  })

  it('a ray that started off-screen to the left is clipped at x = 0', () => {
    const { scope, ops } = fakeScope()
    drawRays(scope, [ray({ startPos: -9999, endPos: null })], proj, 1)
    expect(ops.find((o) => o.op === 'moveTo')!.args[0]).toBe(0)
  })

  it('line styles become dash patterns scaled by the pixel ratio', () => {
    expect(dashPattern('solid', 2)).toEqual([])
    expect(dashPattern('dashed', 2)).toEqual([12, 8])
    expect(dashPattern('dotted', 1)).toEqual([1.5, 3])
    const { scope, ops } = fakeScope({ horizontalPixelRatio: 2, verticalPixelRatio: 2 })
    drawRays(scope, [ray({ lineStyle: 'dashed' })], proj, 1)
    expect(ops.find((o) => o.op === 'stroke')!.dash).toEqual([12, 8])
  })

  it('writes the label near the right end, only if the visible part is long enough', () => {
    const long = fakeScope()
    drawRays(long.scope, [ray()], proj, 1)
    const t = long.ops.find((o) => o.op === 'fillText')!
    expect(t.args[0]).toBe('Asia High')
    expect(t.args[1]).toBe(200 - 6) // right-aligned 6 px before the end
    expect(t.fill).toBe('#f59e0b')
    const short = fakeScope()
    drawRays(short.scope, [ray({ startPos: 18, endPos: 20 })], proj, 1)
    expect(short.ops.some((o) => o.op === 'fillText')).toBe(false)
  })

  it('skips rays outside the pane vertically or horizontally, and applies opacity', () => {
    const { scope, ops } = fakeScope()
    drawRays(scope, [ray({ price: 900 }), ray({ startPos: 60, endPos: 70 }), ray({ price: -50 })], proj, 1)
    expect(ops.filter((o) => o.op === 'stroke')).toHaveLength(0)
    const o2 = fakeScope()
    drawRays(o2.scope, [ray()], proj, 0.3)
    expect(o2.ops.every((o) => o.alpha === 0.3)).toBe(true)
  })
})
