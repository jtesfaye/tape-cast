import { describe, expect, it, vi } from 'vitest'
import type { TradeItem, TradeRenderOptions } from '../tradeModel'
import type { BitmapScope, Projector } from './draw'
import { drawTradeBoxes, drawTradeLines } from './drawTrades'

function fakeScope() {
  const calls: { op: string; args: unknown[]; fill: string }[] = []
  const state: Record<string, unknown> = { fillStyle: '', strokeStyle: '' }
  const ctx = new Proxy({} as Record<string, unknown>, {
    get: (_t, k: string) => (k in state ? state[k] : (...args: unknown[]) => void calls.push({ op: k, args, fill: String(state.fillStyle) })),
    set: (_t, k: string, v) => ((state[k] = v), true)
  })
  const scope: BitmapScope = {
    context: ctx as unknown as CanvasRenderingContext2D, horizontalPixelRatio: 1, verticalPixelRatio: 1,
    mediaSize: { width: 400, height: 300 }
  }
  return { scope, calls, ctx }
}
const proj: Projector = { x: (p) => p * 10, y: (price) => 300 - price }
const opts: TradeRenderOptions = { winColor: '#00ff00', lossColor: '#ff0000', showBoxes: true, selectedId: null }
const item = (over: Partial<TradeItem> = {}): TradeItem => ({
  id: 'T-001', side: 'LONG', entryPos: 5, exitPos: 15, entryTime: 1, exitTime: 2, entryPrice: 100, exitPrice: 120,
  stopLoss: 90, takeProfit: 130, pnl: 400, win: true, ...over
})

describe('drawTradeBoxes', () => {
  it('draws a target box and a stop box (2 per trade) in win/loss colours', () => {
    const { scope, calls } = fakeScope()
    expect(drawTradeBoxes(scope, [item()], proj, opts, 1, null)).toBe(2)
    expect(calls.filter((c) => c.op === 'fillRect' && c.fill.startsWith('rgba(0, 255, 0, 0.14'))).toHaveLength(1)
    expect(calls.some((c) => c.op === 'fillRect' && c.fill.startsWith('rgba(255, 0, 0, 0.14'))).toBe(true)
  })

  it('skips missing SL/TP and off-screen trades', () => {
    const { scope } = fakeScope()
    expect(drawTradeBoxes(scope, [item({ stopLoss: null, takeProfit: null })], proj, opts, 1, null)).toBe(0)
    expect(drawTradeBoxes(scope, [item({ entryPos: 100, exitPos: 120 })], proj, opts, 1, null)).toBe(0) // x >= 400
    expect(drawTradeBoxes(scope, [item()], proj, opts, 1, { from: 200, to: 300 })).toBe(0) // culled by the visible range
  })
})

describe('drawTradeLines', () => {
  it('draws a dashed connector per visible trade', () => {
    const { scope, calls, ctx } = fakeScope()
    const dashes: number[][] = []
    ;(ctx as unknown as { setLineDash: (d: number[]) => void }).setLineDash = (d) => void dashes.push(d)
    const items = [item(), item({ id: 'T-002', pnl: -5, win: false, entryPos: 20, exitPos: 25 })]
    expect(drawTradeLines(scope, items, proj, opts, 1, null)).toBe(2)
    expect(calls.filter((c) => c.op === 'stroke')).toHaveLength(2)
    expect(dashes).toContainEqual([5, 4])
  })

  it('outlines the selected trade (only when selected)', () => {
    const { scope, calls } = fakeScope()
    drawTradeLines(scope, [item()], proj, { ...opts, selectedId: 'T-001' }, 1, null)
    expect(calls.some((c) => c.op === 'strokeRect')).toBe(true)
    const none = fakeScope()
    drawTradeLines(none.scope, [item()], proj, opts, 1, null)
    expect(none.calls.some((c) => c.op === 'strokeRect')).toBe(false)
  })

  it('culls connectors outside the visible range but still outlines the selected trade', () => {
    const { scope, calls } = fakeScope()
    expect(drawTradeLines(scope, [item()], proj, { ...opts, selectedId: 'T-001' }, 1, { from: 500, to: 600 })).toBe(0)
    expect(calls.some((c) => c.op === 'strokeRect')).toBe(true)
  })
})

// keep vi imported for future spies
void vi
