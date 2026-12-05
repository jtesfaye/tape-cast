import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ChildProcess } from 'node:child_process'
import type { BacktestResultPayload, IndicatorOutputPayload, Result } from '../shared/types'
import { IndicatorWorkerClient } from './indicatorWorker'

/** Fake `python -m workshop.cli worker`: records requests, lets the test emit lines / exit. pid is undefined on purpose (never signals a real group). */
class FakeChild extends EventEmitter {
  stdin = { write: vi.fn(), on: vi.fn() }
  stdout = new PassThrough()
  stderr = new PassThrough()
  killed = false
  kill() {
    this.killed = true
    return true
  }
  get sent(): Record<string, unknown>[] {
    return this.stdin.write.mock.calls.map((c) => JSON.parse(String(c[0]).trim()))
  }
  say(obj: unknown) {
    this.stdout.write(JSON.stringify(obj) + '\n')
  }
  ready() {
    this.say({ event: 'ready', pid: 1 })
  }
  die(code: number | null, signal: NodeJS.Signals | null = null) {
    this.emit('exit', code, signal)
  }
}

const okPayload = (script = 's.py', over: Record<string, unknown> = {}): IndicatorOutputPayload => ({
  meta: { script_name: script, execution_ms: 1, error: null, ...over },
  overlays: { lines: [], zones: [], horizontal_levels: [], markers: [] }
})
const flush = () => vi.advanceTimersByTimeAsync(0)

describe('IndicatorWorkerClient (fake child process)', () => {
  let dir: string
  let script: string
  let children: FakeChild[]
  let client: IndicatorWorkerClient
  let timeoutMs: number
  let btTimeoutMs: number

  const mk = (supersedeKillMs = 2000) =>
    new IndicatorWorkerClient({
      repoRoot: dir,
      getPythonPath: () => process.execPath, // exists; never actually executed
      getTimeoutMs: () => timeoutMs,
      getBacktestTimeoutMs: () => btTimeoutMs,
      supersedeKillMs,
      spawnFn: () => {
        const c = new FakeChild()
        children.push(c)
        return c as unknown as ChildProcess
      }
    })
  const req = (over: Record<string, unknown> = {}) => ({
    scriptPath: script, source: dir, timeframe: '5m' as const, params: {}, ...over
  })
  const lastRun = () => children[children.length - 1]

  beforeEach(() => {
    vi.useFakeTimers()
    dir = mkdtempSync(join(tmpdir(), 'wk-fakew-'))
    script = join(dir, 's.py')
    writeFileSync(script, 'def compute(df, params): return {}\n')
    children = []
    timeoutMs = 30_000
    btTimeoutMs = 120_000
    client = mk()
  })
  afterEach(() => {
    client.dispose()
    vi.useRealTimers()
    rmSync(dir, { recursive: true, force: true })
  })

  it('starts lazily, sends one JSON line per request and resolves from the matching response', async () => {
    expect(children).toHaveLength(0)
    const p = client.run(req({ start: 5, end: 9, maxBars: 77, params: { length: 3 } }))
    await flush()
    expect(children).toHaveLength(1)
    const sent = lastRun().sent
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({
      op: 'run', script, source: dir, timeframe: '5m', start: 5, end: 9, max_bars: 77, params: { length: 3 }
    })
    lastRun().ready()
    lastRun().say({ id: sent[0].id, ok: true, result: okPayload() })
    expect(await p).toEqual({ ok: true, data: okPayload() })
    expect(children).toHaveLength(1) // kept alive
  })

  it('reassembles responses split across chunks and handles several lines in one chunk', async () => {
    const p1 = client.run(req())
    await flush()
    const id1 = lastRun().sent[0].id
    const line = JSON.stringify({ id: id1, ok: true, result: okPayload('a.py') }) + '\n'
    lastRun().stdout.write(line.slice(0, 20))
    await flush()
    lastRun().stdout.write(line.slice(20))
    expect(((await p1) as { data: IndicatorOutputPayload }).data.meta.script_name).toBe('a.py')

    const d1 = client.describe(script)
    await flush()
    const id2 = lastRun().sent[1].id
    lastRun().stdout.write(
      'garbage that is not json\n' + JSON.stringify({ id: 9999, ok: true, result: {} }) + '\n' +
        JSON.stringify({ id: id2, ok: true, result: { script_name: 's.py', params: [], error: null } }) + '\n'
    )
    expect(await d1).toEqual({ ok: true, data: { script_name: 's.py', params: [], error: null } })
  })

  it('maps runner failures (ok:false) to error codes', async () => {
    const p = client.run(req())
    await flush()
    lastRun().say({
      id: lastRun().sent[0].id, ok: false,
      error: { type: 'FileNotFoundError', message: 'source not found: /x', traceback: 'tb' }
    })
    expect(await p).toMatchObject({ ok: false, error: { code: 'SOURCE_NOT_FOUND', detail: 'tb' } })
    const q = client.run(req())
    await flush()
    lastRun().say({ id: lastRun().sent[1].id, ok: false, error: { type: 'ValueError', message: 'bad tf' } })
    expect(await q).toMatchObject({ ok: false, error: { code: 'PYTHON_FAILED', message: 'bad tf' } })
  })

  it('pre-checks the script and dataset paths without spawning', async () => {
    expect(await client.run(req({ scriptPath: join(dir, 'missing.py') }))).toMatchObject({
      ok: false, error: { code: 'SCRIPT_NOT_FOUND' }
    })
    expect(await client.run(req({ source: join(dir, 'missing-data') }))).toMatchObject({
      ok: false, error: { code: 'SOURCE_NOT_FOUND' }
    })
    expect(children).toHaveLength(0)
  })

  describe('timeouts', () => {
    it('kills a hung run after the timeout, answers with an error payload and restarts for the next request', async () => {
      timeoutMs = 5000
      const p = client.run(req())
      await flush()
      lastRun().ready()
      await flush()
      const first = lastRun()
      await vi.advanceTimersByTimeAsync(4999)
      expect(first.killed).toBe(false)
      await vi.advanceTimersByTimeAsync(2)
      const r = (await p) as { ok: true; data: IndicatorOutputPayload }
      expect(r.ok).toBe(true)
      expect(r.data.meta.error).toMatch(/^Timed out after 5s/)
      expect(r.data.overlays.lines).toEqual([])
      expect(first.killed).toBe(false) // pid-less fake: killTree is a no-op, the client just detaches from it
      // late output of the dead worker is ignored; the next request goes to a NEW worker
      const next = client.run(req())
      await flush()
      expect(children).toHaveLength(2)
      first.say({ id: 1, ok: true, result: okPayload('stale.py') })
      children[1].ready()
      children[1].say({ id: children[1].sent[0].id, ok: true, result: okPayload('new.py') })
      expect(((await next) as { data: IndicatorOutputPayload }).data.meta.script_name).toBe('new.py')
      expect(client.starts).toBe(2)
    })

    it('Python start-up does not count against the run timeout (timer starts at "ready")', async () => {
      timeoutMs = 5000
      const p = client.run(req())
      await flush()
      await vi.advanceTimersByTimeAsync(20_000) // slow imports: still no timeout
      lastRun().ready() // now the 5 s run clock starts
      await vi.advanceTimersByTimeAsync(4000)
      lastRun().say({ id: lastRun().sent[0].id, ok: true, result: okPayload() })
      expect((await p).ok).toBe(true)
      expect(((await p) as { data: IndicatorOutputPayload }).data.meta.error).toBeNull()
    })

    it('uses the configured timeout (settings) for every run', async () => {
      timeoutMs = 1000
      const p = client.run(req())
      await flush()
      lastRun().ready()
      await vi.advanceTimersByTimeAsync(1100)
      expect(((await p) as { data: IndicatorOutputPayload }).data.meta.error).toMatch(/^Timed out after 1s/)
    })

    it('a hung describe is reported as a script-level error, not a rejection', async () => {
      timeoutMs = 2000
      const p = client.describe(script)
      await flush()
      lastRun().ready()
      await vi.advanceTimersByTimeAsync(2100)
      expect(await p).toMatchObject({ ok: true, data: { params: [], error: expect.stringMatching(/Timed out after 2s/) } })
    })
  })

  describe('worker death', () => {
    it('reports the crash (exit code + stderr tail), then restarts on the next request', async () => {
      const p = client.run(req())
      await flush()
      lastRun().ready()
      lastRun().stderr.write('Fatal Python error: Segmentation fault\n')
      await flush()
      lastRun().die(null, 'SIGSEGV')
      const r = (await p) as { ok: true; data: IndicatorOutputPayload }
      expect(r.data.meta.error).toContain('worker process died (signal SIGSEGV)')
      expect(r.data.meta.error).toContain('Segmentation fault')
      const q = client.run(req())
      await flush()
      expect(children).toHaveLength(2)
      children[1].ready()
      children[1].say({ id: children[1].sent[0].id, ok: true, result: okPayload() })
      expect((await q).ok).toBe(true)
    })

    it('an idle worker that dies is simply restarted by the next request (no error)', async () => {
      const p = client.run(req())
      await flush()
      lastRun().say({ id: lastRun().sent[0].id, ok: true, result: okPayload() })
      await p
      lastRun().die(1)
      const q = client.run(req())
      await flush()
      expect(children).toHaveLength(2)
      children[1].say({ id: children[1].sent[0].id, ok: true, result: okPayload('again.py') })
      expect(((await q) as { data: IndicatorOutputPayload }).data.meta.script_name).toBe('again.py')
    })

    it('a request queued behind a crashed one is sent to the restarted worker', async () => {
      const a = client.run(req())
      await flush()
      lastRun().ready()
      // dies while 'a' runs; 'describe' is waiting in the queue behind it
      const d = client.describe(script)
      lastRun().die(3)
      await a
      await flush()
      expect(children).toHaveLength(2)
      expect(children[1].sent[0]).toMatchObject({ op: 'describe', script })
      children[1].say({ id: children[1].sent[0].id, ok: true, result: { script_name: 's.py', params: [], error: null } })
      expect((await d).ok).toBe(true)
    })

    it('spawn failure (missing interpreter) is reported as SPAWN_FAILED', async () => {
      const c = new IndicatorWorkerClient({
        repoRoot: dir, getPythonPath: () => join(dir, 'no-python'), getTimeoutMs: () => 1000
      })
      expect(await c.run(req())).toMatchObject({ ok: false, error: { code: 'SPAWN_FAILED' } })
    })
  })

  describe('superseding', () => {
    it('only the newest of several queued runs executes; the older ones resolve as ABORTED', async () => {
      const a = client.run(req({ params: { n: 1 } })) // executing
      await flush()
      const b = client.run(req({ params: { n: 2 } }))
      const c = client.run(req({ params: { n: 3 } }))
      const d = client.run(req({ params: { n: 4 } }))
      expect(await b).toMatchObject({ ok: false, error: { code: 'ABORTED' } })
      expect(await c).toMatchObject({ ok: false, error: { code: 'ABORTED' } })
      expect(await a).toMatchObject({ ok: false, error: { code: 'ABORTED' } }) // executing one: result dropped
      // worker finishes the old run -> newest is sent next
      lastRun().say({ id: lastRun().sent[0].id, ok: true, result: okPayload('old.py') })
      await flush()
      expect(lastRun().sent).toHaveLength(2)
      expect(lastRun().sent[1]).toMatchObject({ params: { n: 4 } })
      lastRun().say({ id: lastRun().sent[1].id, ok: true, result: okPayload('new.py') })
      expect(((await d) as { data: IndicatorOutputPayload }).data.meta.script_name).toBe('new.py')
      expect(client.starts).toBe(1) // no restart: the old one finished in time
    })

    it('a superseded run that is still executing after supersedeKillMs gets the worker restarted', async () => {
      client = mk(2000)
      const a = client.run(req({ params: { n: 1 } }))
      await flush()
      lastRun().ready()
      const b = client.run(req({ params: { n: 2 } }))
      expect(await a).toMatchObject({ ok: false, error: { code: 'ABORTED' } })
      await vi.advanceTimersByTimeAsync(1900)
      expect(children).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(200)
      expect(children).toHaveLength(2) // killed + restarted
      expect(children[1].sent[0]).toMatchObject({ params: { n: 2 } })
      children[1].ready()
      children[1].say({ id: children[1].sent[0].id, ok: true, result: okPayload('b.py') })
      expect(((await b) as { data: IndicatorOutputPayload }).data.meta.script_name).toBe('b.py')
    })

    it('describe requests are never dropped by newer runs', async () => {
      const a = client.run(req())
      await flush()
      const d = client.describe(script)
      const r2 = client.run(req())
      lastRun().say({ id: lastRun().sent[0].id, ok: true, result: okPayload() })
      await flush()
      expect(lastRun().sent[1]).toMatchObject({ op: 'describe' })
      lastRun().say({ id: lastRun().sent[1].id, ok: true, result: { script_name: 's.py', params: [], error: null } })
      expect((await d).ok).toBe(true)
      await flush()
      expect(lastRun().sent[2]).toMatchObject({ op: 'run' })
      lastRun().say({ id: lastRun().sent[2].id, ok: true, result: okPayload() })
      expect((await r2).ok).toBe(true)
      expect((await a).ok).toBe(false)
    })
  })

  describe('backtest op', () => {
    const btPayload = (error: string | null = null): BacktestResultPayload => ({
      summary: { net_pnl: 0, win_rate: 0, profit_factor: null, max_drawdown: 0, total_trades: 0 },
      equity_curve: [],
      trades: [],
      meta: { strategy: null, script_name: 's.py', error }
    })
    const config = () => ({ strategy: script, source: dir, timeframe: '5m' as const, params: { fast: 3 } })

    it('sends op "backtest" with the config (max_bars defaulted) and resolves from the response', async () => {
      const p = client.backtest({ config: config() })
      await flush()
      lastRun().ready()
      await flush()
      const sent = lastRun().sent[0]
      expect(sent).toMatchObject({ op: 'backtest', config: { strategy: script, source: dir, timeframe: '5m', params: { fast: 3 } } })
      expect((sent.config as { max_bars: number }).max_bars).toBeGreaterThan(0)
      lastRun().say({ id: sent.id, ok: true, result: btPayload() })
      expect(await p).toEqual({ ok: true, data: btPayload() })
    })

    it('reads a config file and resolves relative strategy/source paths next to it', async () => {
      mkdirSync(join(dir, 'data'))
      const cfg = join(dir, 'c.json')
      writeFileSync(cfg, JSON.stringify({ strategy: 's.py', source: 'data', timeframe: '1h' }))
      const p = client.backtest({ configPath: cfg })
      await vi.waitFor(() => expect(children).toHaveLength(1)) // the config is read from real disk
      lastRun().ready()
      await flush()
      const sent = lastRun().sent[0]
      expect(sent).toMatchObject({ op: 'backtest', config: { strategy: script, source: join(dir, 'data'), timeframe: '1h' } })
      lastRun().say({ id: sent.id, ok: true, result: btPayload() })
      expect((await p).ok).toBe(true)
    })

    it('reports a missing / malformed config and a missing strategy without spawning', async () => {
      expect(await client.backtest({ configPath: join(dir, 'nope.json') })).toMatchObject({
        ok: false, error: { code: 'SCRIPT_NOT_FOUND' }
      })
      writeFileSync(join(dir, 'bad.json'), '{not json')
      expect(await client.backtest({ configPath: join(dir, 'bad.json') })).toMatchObject({ ok: false, error: { code: 'UNKNOWN' } })
      expect(await client.backtest({ config: { ...config(), strategy: join(dir, 'missing.py') } })).toMatchObject({ ok: false })
      expect(children).toHaveLength(0)
    })

    it('uses the backtest timeout (not the indicator one) and answers with an error payload', async () => {
      timeoutMs = 1000
      btTimeoutMs = 4000
      const p = client.backtest({ config: config() })
      await flush()
      lastRun().ready()
      await vi.advanceTimersByTimeAsync(3900)
      expect(lastRun().killed).toBe(false)
      await vi.advanceTimersByTimeAsync(200)
      const r = (await p) as { ok: true; data: BacktestResultPayload }
      expect(r.ok).toBe(true)
      expect(r.data.meta?.error).toMatch(/^Timed out after 4s/)
      expect(r.data.trades).toEqual([])
    })

    it('a worker crash during a backtest is reported in the payload, then the worker restarts', async () => {
      const p = client.backtest({ config: config() })
      await flush()
      lastRun().ready()
      await flush()
      lastRun().stderr.write('MemoryError\n')
      await flush()
      lastRun().die(137)
      const r = (await p) as { ok: true; data: BacktestResultPayload }
      expect(r.data.meta?.error).toMatch(/137|MemoryError/)
      const next = client.backtest({ config: config() })
      await flush()
      expect(children).toHaveLength(2)
      children[1].ready()
      await flush()
      children[1].say({ id: children[1].sent[0].id, ok: true, result: btPayload() })
      expect((await next).ok).toBe(true)
    })

    it('a newer backtest supersedes older ones (ABORTED), while indicator runs are never dropped', async () => {
      const a = client.backtest({ config: config() }) // executing
      await flush()
      const b = client.backtest({ config: config() })
      const c = client.backtest({ config: config() })
      const run = client.run(req())
      expect(await a).toMatchObject({ ok: false, error: { code: 'ABORTED' } })
      expect(await b).toMatchObject({ ok: false, error: { code: 'ABORTED' } })
      lastRun().ready()
      lastRun().say({ id: lastRun().sent[0].id, ok: true, result: btPayload() }) // the dropped one finishes
      await flush()
      lastRun().say({ id: lastRun().sent[1].id, ok: true, result: btPayload() })
      await flush()
      lastRun().say({ id: lastRun().sent[2].id, ok: true, result: okPayload() })
      expect(lastRun().sent.map((m) => m.op)).toEqual(['backtest', 'backtest', 'run'])
      expect((await c).ok).toBe(true)
      expect((await run).ok).toBe(true)
    })
  })

  it('warmUp starts the worker without a request; dispose kills it and refuses new work', async () => {
    client.warmUp()
    expect(children).toHaveLength(1)
    client.warmUp()
    expect(children).toHaveLength(1)
    client.dispose()
    const r: Result<IndicatorOutputPayload> = await client.run(req())
    expect(r).toMatchObject({ ok: false, error: { code: 'SPAWN_FAILED' } })
    expect(children).toHaveLength(1)
  })
})
