import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type IndicatorOutputPayload, type ParamSpecInfo, type ScriptChangeEvent } from '@shared/types'

const ws = vi.hoisted(() => ({
  loadMarketData: vi.fn(),
  getDatasetInfo: vi.fn(),
  getSettings: vi.fn(),
  setSettings: vi.fn(),
  pickDataset: vi.fn(),
  onLoadProgress: vi.fn(),
  watchScript: vi.fn(),
  runIndicator: vi.fn(),
  describeScript: vi.fn(),
  pickScript: vi.fn()
}))
vi.mock('../services', () => ({ workspace: ws }))

import { WorkspaceError } from '../services/WorkspaceService'
import { useAppStore } from './useAppStore'
import { mergeTriggers, PARAM_DEBOUNCE_MS, useScriptStore } from './useScriptStore'

const SCRIPT = '/repo/indicators/ema.py'
const schema: ParamSpecInfo[] = [
  { name: 'length', default: 20, type: 'int', min: 2, max: 200, step: 1, choices: null, label: 'EMA length' },
  { name: 'color', default: '#3b82f6', type: 'str', min: null, max: null, step: null, choices: null, label: 'color' }
]
const ok = (over: Partial<IndicatorOutputPayload['meta']> = {}): IndicatorOutputPayload => ({
  meta: { script_name: 'ema.py', execution_ms: 3, error: null, total_ms: 50, params_schema: schema, ...over },
  overlays: { lines: [], zones: [], horizontal_levels: [], markers: [] }
})
const bar = { time: 1, open: 1, high: 2, low: 0.5, close: 1.5, volume: 1 }
const loadMeta = {
  source: '/data', timeframe: '5m' as const, start: null, end: null, bar_count: 2, total_bars_available: 2,
  first_time: 1000, last_time: 2000, truncated: false, cache_hit: true, elapsed_ms: 1, window_days: 1
}

function deferred<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)))
  return { promise, resolve, reject }
}

let fileChange: ((e: ScriptChangeEvent) => void) | undefined
const unwatch = vi.fn()
const initialApp = useAppStore.getState()
const initialScript = useScriptStore.getState()

function setChartData(over: Record<string, unknown> = {}) {
  useAppStore.setState({
    bars: [bar, bar], meta: loadMeta, barsTimeframe: '5m', datasetPath: '/data', dataSeq: 1, loading: false, ...over
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  fileChange = undefined
  useAppStore.setState({ ...initialApp }, true)
  useScriptStore.setState({ ...initialScript }, true)
  ws.getSettings.mockResolvedValue({ ...DEFAULT_SETTINGS, activeScriptPath: SCRIPT })
  ws.setSettings.mockResolvedValue({})
  ws.describeScript.mockResolvedValue({ script_name: 'ema.py', params: schema, error: null })
  ws.runIndicator.mockImplementation(async () => ok())
  ws.watchScript.mockImplementation((_p: string, cb: (e: ScriptChangeEvent) => void) => {
    fileChange = cb
    return unwatch
  })
  setChartData()
})
afterEach(async () => {
  await useScriptStore.getState().whenIdle()
  useScriptStore.getState().dispose()
  vi.useRealTimers()
})

const change = (over: Partial<ScriptChangeEvent> = {}): ScriptChangeEvent => ({
  scriptPath: SCRIPT, seq: 1, detectedAt: 1, mtimeMs: Date.now() - 80, detectLatencyMs: 60, ...over
})

describe('init', () => {
  it('restores settings, watches + describes the script and runs it on the chart bars', async () => {
    ws.getSettings.mockResolvedValue({
      ...DEFAULT_SETTINGS, activeScriptPath: SCRIPT, autoReload: false, scriptParams: { [SCRIPT]: { length: 50 } }
    })
    await useScriptStore.getState().init()
    await useScriptStore.getState().whenIdle()
    const s = useScriptStore.getState()
    expect(s.activeScriptPath).toBe(SCRIPT)
    expect(s.autoReload).toBe(false)
    expect(ws.watchScript).toHaveBeenCalledWith(SCRIPT, expect.any(Function))
    expect(ws.describeScript).toHaveBeenCalledWith(SCRIPT)
    // same dataset / timeframe / window as the loaded chart data, params = persisted overrides
    expect(ws.runIndicator).toHaveBeenCalledWith(SCRIPT, '/data', { length: 50 }, {
      timeframe: '5m', start: 1000, end: 2000, maxBars: 300000
    })
    expect(s.scriptStatus.kind).toBe('synced')
    expect(s.lastOutput?.meta.script_name).toBe('ema.py')
  })

  it('without bars it waits; the data load then triggers the first run', async () => {
    setChartData({ bars: [], meta: null, dataSeq: 0 })
    await useScriptStore.getState().init()
    await useScriptStore.getState().whenIdle()
    expect(ws.runIndicator).not.toHaveBeenCalled()
    setChartData({ dataSeq: 1 })
    await useScriptStore.getState().whenIdle()
    expect(ws.runIndicator).toHaveBeenCalledTimes(1)
  })

  it('no active script -> nothing is watched or run', async () => {
    ws.getSettings.mockResolvedValue({ ...DEFAULT_SETTINGS, activeScriptPath: null })
    await useScriptStore.getState().init()
    expect(ws.watchScript).not.toHaveBeenCalled()
    useScriptStore.getState().runNow()
    await useScriptStore.getState().whenIdle()
    expect(ws.runIndicator).not.toHaveBeenCalled()
  })
})

describe('triggers', () => {
  async function ready() {
    await useScriptStore.getState().init()
    await useScriptStore.getState().whenIdle()
    ws.runIndicator.mockClear()
  }

  it('file change runs when Auto-Reload is on, and is ignored when off', async () => {
    await ready()
    fileChange!(change())
    await useScriptStore.getState().whenIdle()
    expect(ws.runIndicator).toHaveBeenCalledTimes(1)
    useScriptStore.getState().setAutoReload(false)
    expect(ws.setSettings).toHaveBeenCalledWith({ autoReload: false })
    fileChange!(change())
    await useScriptStore.getState().whenIdle()
    expect(ws.runIndicator).toHaveBeenCalledTimes(1)
  })

  it('Run Indicator works even with Auto-Reload off', async () => {
    await ready()
    useScriptStore.getState().setAutoReload(false)
    useScriptStore.getState().runNow()
    await useScriptStore.getState().whenIdle()
    expect(ws.runIndicator).toHaveBeenCalledTimes(1)
  })

  it('timeframe / window / dataset changes (new bars) re-run on the new bars', async () => {
    await ready()
    setChartData({ barsTimeframe: '1h', dataSeq: 2, meta: { ...loadMeta, timeframe: '1h', first_time: 500, last_time: 9000 } })
    await useScriptStore.getState().whenIdle()
    expect(ws.runIndicator).toHaveBeenLastCalledWith(SCRIPT, '/data', {}, {
      timeframe: '1h', start: 500, end: 9000, maxBars: 300000
    })
  })

  it('does not run while bars are loading (the data trigger follows)', async () => {
    await ready()
    useAppStore.setState({ loading: true })
    useScriptStore.getState().runNow()
    await useScriptStore.getState().whenIdle()
    expect(ws.runIndicator).not.toHaveBeenCalled()
  })

  it('param changes are debounced (~200ms), persisted per script, then run once', async () => {
    await ready()
    vi.useFakeTimers()
    const st = useScriptStore.getState()
    st.setParam('length', 30)
    vi.advanceTimersByTime(PARAM_DEBOUNCE_MS - 50)
    st.setParam('length', 31)
    vi.advanceTimersByTime(PARAM_DEBOUNCE_MS - 50)
    expect(ws.runIndicator).not.toHaveBeenCalled()
    vi.advanceTimersByTime(60)
    vi.useRealTimers()
    await useScriptStore.getState().whenIdle()
    expect(ws.runIndicator).toHaveBeenCalledTimes(1)
    expect(ws.runIndicator.mock.calls[0][2]).toEqual({ length: 31 })
    expect(ws.setSettings).toHaveBeenCalledWith({ scriptParams: { [SCRIPT]: { length: 31 } } })
    expect(PARAM_DEBOUNCE_MS).toBe(200)
  })

  it('resetParams clears overrides, persists and re-runs', async () => {
    await ready()
    useScriptStore.setState({ paramOverrides: { length: 9 }, allOverrides: { [SCRIPT]: { length: 9 } } })
    useScriptStore.getState().resetParams()
    await useScriptStore.getState().whenIdle()
    expect(ws.runIndicator.mock.calls[0][2]).toEqual({})
    expect(ws.setSettings).toHaveBeenCalledWith({ scriptParams: { [SCRIPT]: {} } })
  })
})

describe('coalescing', () => {
  it('triggers during a run produce exactly one more run, with the latest state', async () => {
    await useScriptStore.getState().init()
    await useScriptStore.getState().whenIdle()
    ws.runIndicator.mockClear()

    const first = deferred<IndicatorOutputPayload>()
    ws.runIndicator.mockImplementationOnce(() => first.promise)
    const st = useScriptStore.getState()
    st.runNow()
    expect(useScriptStore.getState().scriptStatus.kind).toBe('running')
    // five more triggers while the first run is in flight
    fileChange!(change())
    fileChange!(change({ seq: 2 }))
    st.runNow()
    useScriptStore.setState({ paramOverrides: { length: 77 } }) // state changes mid-run
    fileChange!(change({ seq: 3 }))
    st.runNow()
    expect(ws.runIndicator).toHaveBeenCalledTimes(1)
    first.resolve(ok())
    await useScriptStore.getState().whenIdle()
    expect(ws.runIndicator).toHaveBeenCalledTimes(2) // not 6
    expect(ws.runIndicator.mock.calls[1][2]).toEqual({ length: 77 }) // latest params
    expect(useScriptStore.getState().scriptStatus.kind).toBe('synced')
  })

  it('mergeTriggers keeps a queued save timing when a later non-file trigger arrives', () => {
    const merged = mergeTriggers(
      { reason: 'file', at: 1, mtimeMs: 111, detectLatencyMs: 55 },
      { reason: 'params', at: 2 }
    )
    expect(merged).toEqual({ reason: 'params', at: 2, mtimeMs: 111, detectLatencyMs: 55 })
  })

  it('a result for stale bars is discarded; the queued re-run supplies the fresh one', async () => {
    await useScriptStore.getState().init()
    await useScriptStore.getState().whenIdle()
    ws.runIndicator.mockClear()
    const slow = deferred<IndicatorOutputPayload>()
    ws.runIndicator.mockImplementationOnce(() => slow.promise)
    useScriptStore.getState().runNow()
    setChartData({ dataSeq: 2, barsTimeframe: '15m' }) // new bars while running
    slow.resolve(ok({ script_name: 'stale.py' }))
    await useScriptStore.getState().whenIdle()
    expect(ws.runIndicator).toHaveBeenCalledTimes(2)
    expect(useScriptStore.getState().lastOutput?.meta.script_name).toBe('ema.py')
  })
})

describe('status + timings', () => {
  it('synced shows the round trip from the file save (mtime), and records timings', async () => {
    await useScriptStore.getState().init()
    await useScriptStore.getState().whenIdle()
    const mtimeMs = Date.now() - 120
    fileChange!(change({ mtimeMs, detectLatencyMs: 55 }))
    await useScriptStore.getState().whenIdle()
    const s = useScriptStore.getState()
    expect(s.scriptStatus.kind).toBe('synced')
    const ms = (s.scriptStatus as { ms: number }).ms
    expect(ms).toBeGreaterThanOrEqual(120)
    expect(ms).toBeLessThan(2000)
    expect(s.timings).toMatchObject({ detectLatencyMs: 55, runnerMs: 50, reason: 'file' })
    expect(s.timings!.roundTripMs).toBe(ms)
  })

  it('a script error becomes an error status, keeps the previous good output, and keeps the schema', async () => {
    await useScriptStore.getState().init()
    await useScriptStore.getState().whenIdle()
    const good = useScriptStore.getState().lastOutput
    ws.runIndicator.mockResolvedValueOnce(ok({ error: 'Traceback...\nSyntaxError: nope', params_schema: [] }))
    useScriptStore.getState().runNow()
    await useScriptStore.getState().whenIdle()
    const s = useScriptStore.getState()
    expect(s.scriptStatus).toMatchObject({ kind: 'error', errorType: 'syntax' })
    expect(s.lastOutput).toBe(good)
    expect(s.paramsSchema).toEqual(schema) // empty schema from a broken import does not wipe the UI schema
    ws.runIndicator.mockResolvedValueOnce(ok({ error: 'Traceback...\nValueError: boom' }))
    useScriptStore.getState().runNow()
    await useScriptStore.getState().whenIdle()
    expect(useScriptStore.getState().scriptStatus).toMatchObject({ kind: 'error', errorType: 'runtime' })
  })

  it('a runner/IPC failure is shown as a runtime error', async () => {
    await useScriptStore.getState().init()
    await useScriptStore.getState().whenIdle()
    ws.runIndicator.mockRejectedValueOnce(new WorkspaceError('PYTHON_FAILED', 'python died', 'stderr tail'))
    useScriptStore.getState().runNow()
    await useScriptStore.getState().whenIdle()
    const st = useScriptStore.getState().scriptStatus
    expect(st).toMatchObject({ kind: 'error', errorType: 'runtime' })
    expect((st as { traceback: string }).traceback).toContain('stderr tail')
  })

  it('stale overrides (param removed by the script) are pruned and the run is retried once', async () => {
    ws.getSettings.mockResolvedValue({
      ...DEFAULT_SETTINGS, activeScriptPath: SCRIPT, scriptParams: { [SCRIPT]: { length: 50, gone: 1 } }
    })
    ws.describeScript.mockRejectedValue(new Error('describe unavailable')) // schema only known after a run
    ws.runIndicator
      .mockResolvedValueOnce(ok({ error: 'ParamError: unknown parameter(s) [gone]', params_schema: [schema[0]] }))
      .mockResolvedValueOnce(ok())
    await useScriptStore.getState().init()
    await useScriptStore.getState().whenIdle()
    expect(ws.runIndicator).toHaveBeenCalledTimes(2)
    expect(ws.runIndicator.mock.calls[1][2]).toEqual({ length: 50 })
    expect(useScriptStore.getState().scriptStatus.kind).toBe('synced')
    expect(ws.setSettings).toHaveBeenCalledWith({ scriptParams: { [SCRIPT]: { length: 50 } } })
  })
})

describe('script selection', () => {
  it('selectScript persists, re-watches (old watch released), loads that script\'s overrides and runs', async () => {
    ws.getSettings.mockResolvedValue({
      ...DEFAULT_SETTINGS, activeScriptPath: SCRIPT, scriptParams: { '/x/fvg.py': { max_zones: 5 } }
    })
    await useScriptStore.getState().init()
    await useScriptStore.getState().whenIdle()
    ws.runIndicator.mockClear()
    await useScriptStore.getState().selectScript('/x/fvg.py')
    await useScriptStore.getState().whenIdle()
    expect(unwatch).toHaveBeenCalledTimes(1)
    expect(ws.watchScript).toHaveBeenLastCalledWith('/x/fvg.py', expect.any(Function))
    expect(ws.setSettings).toHaveBeenCalledWith({ activeScriptPath: '/x/fvg.py' })
    expect(ws.runIndicator).toHaveBeenCalledTimes(1)
    expect(ws.runIndicator.mock.calls[0].slice(0, 3)).toEqual(['/x/fvg.py', '/data', { max_zones: 5 }])
  })

  it('pickScript ignores a cancelled dialog', async () => {
    await useScriptStore.getState().init()
    await useScriptStore.getState().whenIdle()
    ws.pickScript.mockResolvedValueOnce(null)
    await useScriptStore.getState().pickScript()
    expect(ws.watchScript).toHaveBeenCalledTimes(1)
    ws.pickScript.mockResolvedValueOnce('/x/rsi.py')
    await useScriptStore.getState().pickScript()
    expect(useScriptStore.getState().activeScriptPath).toBe('/x/rsi.py')
  })

  it('a describe error (syntax error in the script) is surfaced', async () => {
    ws.describeScript.mockResolvedValue({ script_name: 'ema.py', params: [], error: 'Traceback\nSyntaxError: x' })
    await useScriptStore.getState().init()
    await useScriptStore.getState().whenIdle()
    // the run also reports; either way the pill ends in a syntax error
    ws.runIndicator.mockResolvedValue(ok({ error: 'Traceback\nSyntaxError: x', params_schema: [] }))
    useScriptStore.getState().runNow()
    await useScriptStore.getState().whenIdle()
    expect(useScriptStore.getState().scriptStatus).toMatchObject({ kind: 'error', errorType: 'syntax' })
  })
})

describe('script viewer / params panel support', () => {
  async function ready() {
    await useScriptStore.getState().init()
    await useScriptStore.getState().whenIdle()
    ws.runIndicator.mockClear()
    ws.describeScript.mockClear()
  }

  it('every file change bumps scriptRevision (the viewer re-reads the file), also with Auto-Reload off', async () => {
    await ready()
    const rev0 = useScriptStore.getState().scriptRevision
    fileChange!(change())
    expect(useScriptStore.getState().scriptRevision).toBe(rev0 + 1)
    useScriptStore.getState().setAutoReload(false)
    fileChange!(change({ seq: 2 }))
    expect(useScriptStore.getState().scriptRevision).toBe(rev0 + 2)
    await useScriptStore.getState().whenIdle()
  })

  it('Auto-Reload off: a file change re-describes (PARAMS may have changed) instead of running', async () => {
    await ready()
    useScriptStore.getState().setAutoReload(false)
    const newSchema: ParamSpecInfo[] = [{ ...schema[0], name: 'period', label: 'Period' }]
    ws.describeScript.mockResolvedValueOnce({ script_name: 'ema.py', params: newSchema, error: null })
    fileChange!(change())
    await vi.waitFor(() => expect(useScriptStore.getState().paramsSchema.map((p) => p.name)).toEqual(['period']))
    expect(ws.describeScript).toHaveBeenCalledTimes(1)
    expect(ws.runIndicator).not.toHaveBeenCalled()
  })

  it('Auto-Reload on: no extra describe on a file change (the run reports the schema)', async () => {
    await ready()
    fileChange!(change())
    await useScriptStore.getState().whenIdle()
    expect(ws.describeScript).not.toHaveBeenCalled()
    expect(ws.runIndicator).toHaveBeenCalledTimes(1)
  })

  it('Auto-Reload off: fixing a broken script clears the stale error status', async () => {
    await ready()
    useScriptStore.getState().setAutoReload(false)
    ws.describeScript.mockResolvedValueOnce({ script_name: 'ema.py', params: [], error: 'Traceback\nSyntaxError: x' })
    fileChange!(change())
    await vi.waitFor(() => expect(useScriptStore.getState().scriptStatus.kind).toBe('error'))
    ws.describeScript.mockResolvedValueOnce({ script_name: 'ema.py', params: schema, error: null })
    fileChange!(change({ seq: 2 }))
    await vi.waitFor(() => expect(useScriptStore.getState().scriptStatus.kind).toBe('idle'))
  })

  it('timings carry the write time and the apply time (smoke measures save -> rendered from them)', async () => {
    await ready()
    const mtimeMs = Date.now() - 100
    fileChange!(change({ mtimeMs }))
    await useScriptStore.getState().whenIdle()
    const t = useScriptStore.getState().timings!
    expect(t.writeAt).toBe(mtimeMs)
    expect(t.appliedAt - t.writeAt).toBe(t.roundTripMs)
  })

  it('selecting a script bumps the revision', async () => {
    await ready()
    const rev0 = useScriptStore.getState().scriptRevision
    await useScriptStore.getState().selectScript('/x/rsi.py')
    expect(useScriptStore.getState().scriptRevision).toBeGreaterThan(rev0)
    await useScriptStore.getState().whenIdle()
  })
})
