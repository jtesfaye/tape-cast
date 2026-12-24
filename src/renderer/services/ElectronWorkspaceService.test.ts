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
    watchScript: vi.fn(),
    unwatchScript: vi.fn(),
    onScriptChanged: vi.fn(),
    runIndicator: vi.fn(),
    describeScript: vi.fn(),
    pickScript: vi.fn(),
    readScriptText: vi.fn(),
    listScripts: vi.fn(),
    writeClipboard: vi.fn(),
    runBacktest: vi.fn(),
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

  it('runBacktest sends the config path; runBacktestConfig sends the config object', async () => {
    const payload = { summary: {}, equity_curve: [], trades: [] }
    const runBacktest = vi.fn().mockResolvedValue({ ok: true, data: payload })
    setBridge(makeBridge({ runBacktest }))
    const svc = new ElectronWorkspaceService()
    expect(await svc.runBacktest('/c.json')).toBe(payload)
    expect(runBacktest).toHaveBeenLastCalledWith({ configPath: '/c.json' })
    const config = { strategy: '/s.py', source: '/d', timeframe: '5m' as const }
    expect(await svc.runBacktestConfig(config)).toBe(payload)
    expect(runBacktest).toHaveBeenLastCalledWith({ config })
  })

  it('runBacktest maps runner failures to WorkspaceError', async () => {
    const runBacktest = vi.fn().mockResolvedValue({ ok: false, error: { code: 'PYTHON_FAILED', message: 'slow', detail: 'd' } })
    setBridge(makeBridge({ runBacktest }))
    await expect(new ElectronWorkspaceService().runBacktest('/c.json')).rejects.toMatchObject({
      name: 'WorkspaceError',
      code: 'PYTHON_FAILED',
      detail: 'd'
    })
  })

  describe('indicator scripts', () => {
    const payload = {
      meta: { script_name: 'ema.py', execution_ms: 3, error: null, total_ms: 40 },
      overlays: { lines: [], zones: [], horizontal_levels: [], markers: [] }
    }

    it('runIndicator sends one request object: script, dataset, params and the explicit window', async () => {
      const runIndicator = vi.fn().mockResolvedValue({ ok: true, data: payload })
      setBridge(makeBridge({ runIndicator }))
      const res = await new ElectronWorkspaceService().runIndicator(
        '/s/ema.py',
        '/data dir',
        { length: 50 },
        { timeframe: '5m', start: 10, end: 20, maxBars: 300000 }
      )
      expect(res).toEqual(payload)
      expect(runIndicator).toHaveBeenCalledWith({
        scriptPath: '/s/ema.py',
        source: '/data dir',
        params: { length: 50 },
        timeframe: '5m',
        start: 10,
        end: 20,
        maxBars: 300000
      })
    })

    it('runIndicator maps runner failures to WorkspaceError; script errors stay in meta.error', async () => {
      const bridge = makeBridge({
        runIndicator: vi
          .fn()
          .mockResolvedValueOnce({ ok: false, error: { code: 'SCRIPT_NOT_FOUND', message: 'gone' } })
          .mockResolvedValueOnce({ ok: true, data: { ...payload, meta: { ...payload.meta, error: 'Traceback...' } } })
      })
      setBridge(bridge)
      const svc = new ElectronWorkspaceService()
      const win = { timeframe: '1m' as const }
      await expect(svc.runIndicator('/x.py', '/d', {}, win)).rejects.toMatchObject({ code: 'SCRIPT_NOT_FOUND' })
      const ok = await svc.runIndicator('/x.py', '/d', {}, win)
      expect(ok.meta.error).toBe('Traceback...')
    })

    it('listScripts and copyToClipboard go through the bridge', async () => {
      const entries = [{ path: '/repo/indicators/ema.py', name: 'ema.py' }]
      const writeClipboard = vi.fn().mockResolvedValue(undefined)
      setBridge(makeBridge({ listScripts: vi.fn().mockResolvedValue(entries), writeClipboard }))
      const svc = new ElectronWorkspaceService()
      expect(await svc.listScripts()).toEqual(entries)
      await svc.copyToClipboard('Traceback: ...')
      expect(writeClipboard).toHaveBeenCalledWith('Traceback: ...')
    })

    it('describeScript / pickScript / readScriptText', async () => {
      const desc = { script_name: 'ema.py', params: [], error: null }
      setBridge(
        makeBridge({
          describeScript: vi.fn().mockResolvedValue({ ok: true, data: desc }),
          pickScript: vi.fn().mockResolvedValue('/s/fvg.py'),
          readScriptText: vi
            .fn()
            .mockResolvedValueOnce({ ok: true, data: 'print(1)' })
            .mockResolvedValueOnce({ ok: false, error: { code: 'SCRIPT_NOT_FOUND', message: 'nope' } })
        })
      )
      const svc = new ElectronWorkspaceService()
      expect(await svc.describeScript('/s/ema.py')).toEqual(desc)
      expect(await svc.pickScript()).toBe('/s/fvg.py')
      expect(await svc.readScriptText('/s/ema.py')).toBe('print(1)')
      await expect(svc.readScriptText('/s/missing.py')).rejects.toMatchObject({ code: 'SCRIPT_NOT_FOUND' })
    })

    function watchHarness() {
      let listener: ((m: unknown) => void) | undefined
      const off = vi.fn()
      const watchScript = vi.fn().mockResolvedValue({ ok: true, data: { watchId: 'w1' } })
      const unwatchScript = vi.fn().mockResolvedValue(undefined)
      const onScriptChanged = vi.fn((cb: (m: unknown) => void) => {
        listener = cb
        return off
      })
      setBridge(makeBridge({ watchScript, unwatchScript, onScriptChanged: onScriptChanged as never }))
      return { watchScript, unwatchScript, off, emit: (m: unknown) => listener?.(m) }
    }
    const flush = () => new Promise((r) => setTimeout(r, 0))
    const evt = { scriptPath: '/s/a.py', seq: 1, detectedAt: 5, mtimeMs: 1000, detectLatencyMs: 60 }

    it('watchScript delivers only events for its watch id (without the id) and unwatches on unsubscribe', async () => {
      const h = watchHarness()
      const onChange = vi.fn()
      const unsub = new ElectronWorkspaceService().watchScript('/s/a.py', onChange)
      await flush()
      expect(h.watchScript).toHaveBeenCalledWith('/s/a.py', undefined)
      h.emit({ ...evt, watchId: 'other' })
      expect(onChange).not.toHaveBeenCalled()
      h.emit({ ...evt, watchId: 'w1' })
      expect(onChange).toHaveBeenCalledWith(evt)
      unsub()
      expect(h.off).toHaveBeenCalled()
      expect(h.unwatchScript).toHaveBeenCalledWith('w1')
      h.emit({ ...evt, watchId: 'w1' })
      expect(onChange).toHaveBeenCalledTimes(1)
      unsub() // idempotent
      expect(h.unwatchScript).toHaveBeenCalledTimes(1)
    })

    it('the slot ("strategy") reaches the bridge, so indicator and strategy are watched at the same time', async () => {
      const h = watchHarness()
      new ElectronWorkspaceService().watchScript('/s/strat.py', vi.fn(), 'strategy')
      await flush()
      expect(h.watchScript).toHaveBeenCalledWith('/s/strat.py', 'strategy')
    })

    it('listScripts / pickScript pass the kind (indicators by default)', async () => {
      const listScripts = vi.fn().mockResolvedValue([])
      const pickScript = vi.fn().mockResolvedValue(null)
      setBridge(makeBridge({ listScripts, pickScript }))
      const svc = new ElectronWorkspaceService()
      await svc.listScripts('strategies')
      await svc.pickScript('strategies')
      await svc.listScripts()
      expect(listScripts).toHaveBeenNthCalledWith(1, 'strategies')
      expect(pickScript).toHaveBeenCalledWith('strategies')
      expect(listScripts).toHaveBeenNthCalledWith(2, undefined)
    })

    it('unsubscribing before the watch is registered still unwatches it', async () => {
      const h = watchHarness()
      const unsub = new ElectronWorkspaceService().watchScript('/s/a.py', vi.fn())
      unsub()
      await flush()
      expect(h.unwatchScript).toHaveBeenCalledWith('w1')
    })
  })

  it('terminal sessions and clipboard reads go through the bridge', async () => {
    const session = { id: 't1', cwd: '/repo', shell: '/bin/zsh', cols: 80, rows: 24, pid: 7 }
    const off = vi.fn()
    const terminalOpen = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, data: session })
      .mockResolvedValueOnce({ ok: false, error: { code: 'SPAWN_FAILED', message: 'no pty' } })
    const bridge = makeBridge({
      readClipboard: vi.fn().mockResolvedValue('pasted'),
      terminalOpen,
      terminalWrite: vi.fn().mockResolvedValue(true),
      terminalResize: vi.fn().mockResolvedValue(true),
      terminalClose: vi.fn().mockResolvedValue(false),
      onTerminalData: vi.fn().mockReturnValue(off),
      onTerminalExit: vi.fn().mockReturnValue(off)
    })
    setBridge(bridge)
    const svc = new ElectronWorkspaceService()
    expect(await svc.readClipboard()).toBe('pasted')
    expect(await svc.openTerminal(80, 24)).toEqual(session)
    expect(terminalOpen).toHaveBeenCalledWith(80, 24)
    expect(await svc.writeTerminal('t1', 'ls\n')).toBe(true)
    expect(bridge.terminalWrite).toHaveBeenCalledWith('t1', 'ls\n')
    expect(await svc.resizeTerminal('t1', 100, 40)).toBe(true)
    expect(await svc.closeTerminal('t1')).toBe(false)
    expect(svc.onTerminalData(() => undefined)).toBe(off)
    expect(svc.onTerminalExit(() => undefined)).toBe(off)
    await expect(svc.openTerminal(80, 24)).rejects.toMatchObject({ code: 'SPAWN_FAILED', message: 'no pty' })
  })

  it('trade embed convert / worker calls go through the bridge', async () => {
    const run = { id: 'run-1', dir: '/r', createdAt: 1, tradeCount: 2, strategy: 'ema', timeframe: '5m', label: 'run-1' }
    const tradeEmbedConvert = vi.fn().mockResolvedValue({ ok: true, data: run })
    const tradeEmbedReport = vi.fn().mockResolvedValue({ ok: true, data: { meta: { run_id: 'run-1' } } })
    const off = vi.fn()
    setBridge(
      makeBridge({
        tradeEmbedConvert,
        tradeEmbedReport,
        tradeEmbedListRuns: vi.fn().mockResolvedValue([run]),
        onTradeEmbedProgress: vi.fn().mockReturnValue(off),
        tradeEmbedPythonStatus: vi.fn().mockResolvedValue({ path: '/te/python', configured: true, exists: true })
      })
    )
    const svc = new ElectronWorkspaceService()
    const bt = { summary: {}, equity_curve: [], trades: [] }
    expect(await svc.tradeEmbedConvert(bt as never, { timeframe: '5m' })).toEqual(run)
    expect(tradeEmbedConvert).toHaveBeenCalledWith(bt, { timeframe: '5m' })
    expect(await svc.tradeEmbedListRuns()).toEqual([run])
    expect(await svc.tradeEmbedReport()).toEqual({ meta: { run_id: 'run-1' } })
    expect(svc.onTradeEmbedProgress(() => undefined)).toBe(off)
    expect(await svc.tradeEmbedPythonStatus()).toEqual({ path: '/te/python', configured: true, exists: true })
  })

  it('throws a clear error when the bridge is missing', async () => {
    const svc = new ElectronWorkspaceService()
    await expect(svc.getSettings()).rejects.toThrow(/bridge unavailable/i)
  })
})
