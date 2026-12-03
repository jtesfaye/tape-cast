import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkshopBridge } from '@shared/ipc'
import { ElectronWorkspaceService } from './ElectronWorkspaceService'
import { WorkspaceError } from './WorkspaceService'

const meta = {
  source: '/x',
  timeframe: '5m' as const,
  start: null,
  end: null,
  bar_count: 2,
  total_bars_available: 2,
  first_time: 1,
  last_time: 2,
  truncated: false,
  cache_hit: true,
  elapsed_ms: 5,
  window_days: 0
}

function makeBridge(over: Partial<WorkshopBridge> = {}): WorkshopBridge {
  return {
    loadMarketData: vi.fn(),
    getDatasetInfo: vi.fn(),
    getSettings: vi.fn(),
    setSettings: vi.fn(),
    pickDataset: vi.fn(),
    getRuntime: vi.fn(),
    smokeReport: vi.fn(),
    onLoadProgress: vi.fn(),
    ...over
  } as WorkshopBridge
}

function setBridge(b: WorkshopBridge | undefined): void {
  ;(globalThis as { window?: unknown }).window = { workshopBridge: b }
}

describe('ElectronWorkspaceService', () => {
  beforeEach(() => setBridge(undefined))
  afterEach(() => {
    delete (globalThis as { window?: unknown }).window
  })

  it('converts compact [t,o,h,l,c,v] arrays to OHLCV objects', async () => {
    const loadMarketData = vi.fn().mockResolvedValue({
      ok: true,
      data: {
        meta,
        bars: [
          [100, 1, 3, 0.5, 2, 10],
          [160, 2, 4, 1, 3, 20]
        ]
      }
    })
    setBridge(makeBridge({ loadMarketData }))
    const svc = new ElectronWorkspaceService()
    const res = await svc.loadMarketData('/data dir', '5m', { start: 5, maxBars: 9 })
    expect(loadMarketData).toHaveBeenCalledWith('/data dir', '5m', { start: 5, maxBars: 9 })
    expect(res.meta).toEqual(meta)
    expect(res.bars).toEqual([
      { time: 100, open: 1, high: 3, low: 0.5, close: 2, volume: 10 },
      { time: 160, open: 2, high: 4, low: 1, close: 3, volume: 20 }
    ])
  })

  it('defaults load options to {}', async () => {
    const loadMarketData = vi.fn().mockResolvedValue({ ok: true, data: { meta, bars: [] } })
    setBridge(makeBridge({ loadMarketData }))
    await new ElectronWorkspaceService().loadMarketData('/x', '1m')
    expect(loadMarketData).toHaveBeenCalledWith('/x', '1m', {})
  })

  it('maps error envelopes to WorkspaceError with code and detail', async () => {
    setBridge(
      makeBridge({
        loadMarketData: vi.fn().mockResolvedValue({
          ok: false,
          error: { code: 'PYTHON_FAILED', message: 'boom', detail: 'Traceback...' }
        }),
        getDatasetInfo: vi.fn().mockResolvedValue({
          ok: false,
          error: { code: 'SOURCE_NOT_FOUND', message: 'drive unmounted' }
        })
      })
    )
    const svc = new ElectronWorkspaceService()
    const err = await svc.loadMarketData('/x', '1m').catch((e) => e)
    expect(err).toBeInstanceOf(WorkspaceError)
    expect(err).toMatchObject({ code: 'PYTHON_FAILED', message: 'boom', detail: 'Traceback...' })
    await expect(svc.getDatasetInfo('/x')).rejects.toMatchObject({ code: 'SOURCE_NOT_FOUND' })
  })

  it('passes settings / dialog / progress calls through', async () => {
    const off = vi.fn()
    const bridge = makeBridge({
      getSettings: vi.fn().mockResolvedValue({ theme: 'dark' }),
      setSettings: vi.fn().mockResolvedValue({ theme: 'light' }),
      pickDataset: vi.fn().mockResolvedValue('/p'),
      onLoadProgress: vi.fn().mockReturnValue(off)
    })
    setBridge(bridge)
    const svc = new ElectronWorkspaceService()
    expect(await svc.getSettings()).toEqual({ theme: 'dark' })
    expect(await svc.setSettings({ theme: 'light' })).toEqual({ theme: 'light' })
    expect(bridge.setSettings).toHaveBeenCalledWith({ theme: 'light' })
    expect(await svc.pickDataset('folder')).toBe('/p')
    const cb = vi.fn()
    expect(svc.onLoadProgress(cb)).toBe(off)
    expect(bridge.onLoadProgress).toHaveBeenCalledWith(cb)
  })

  it('stubs throw NOT_IMPLEMENTED', () => {
    setBridge(makeBridge())
    const svc = new ElectronWorkspaceService()
    expect(() => svc.runIndicator('a', 'b', {})).toThrow(/Phase 2/)
    expect(() => svc.watchScript('a', () => undefined)).toThrow(/Phase 2/)
    expect(() => svc.runBacktest('c')).toThrow(/Phase 3/)
  })

  it('throws a clear error when the bridge is missing', async () => {
    const svc = new ElectronWorkspaceService()
    await expect(svc.getSettings()).rejects.toThrow(/bridge unavailable/i)
  })
})
