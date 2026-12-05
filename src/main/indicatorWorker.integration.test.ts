// IndicatorWorkerClient against the REAL Python worker (no Electron needed).
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { IndicatorWorkerClient } from './indicatorWorker'
import type { BacktestResultPayload, IndicatorOutputPayload, Result } from '../shared/types'

const repoRoot = resolve(__dirname, '../..')
const hasPython = existsSync(join(repoRoot, '.venv', 'bin', 'python'))

function payload(r: Result<IndicatorOutputPayload>): IndicatorOutputPayload {
  if (!r.ok) throw new Error(`expected ok, got ${JSON.stringify(r.error)}`)
  return r.data
}

describe.skipIf(!hasPython)('IndicatorWorkerClient (real Python worker)', () => {
  let dir: string
  let csv: string
  const T0 = Date.UTC(2024, 2, 1, 14, 0, 0) / 1000
  const ema = join(repoRoot, 'indicators', 'ema.py')
  let timeoutMs = 30_000
  let supersedeKillMs = 2000
  let client: IndicatorWorkerClient

  const mk = () =>
    new IndicatorWorkerClient({
      repoRoot,
      getPythonPath: () => null,
      getTimeoutMs: () => timeoutMs,
      supersedeKillMs,
      startTimeoutMs: 240_000 // a cold Python start can crawl on a loaded machine; only a real hang should fail
    })

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'wk-worker-'))
    csv = join(dir, 'my data.csv') // space in the path on purpose
    const rows = ['time,open,high,low,close,volume']
    for (let i = 0; i < 300; i++) {
      const c = Math.round((100 + Math.sin(i / 10) * 5) * 100) / 100
      rows.push(`${T0 + i * 60},${c - 0.1},${c + 0.4},${c - 0.4},${c},10`)
    }
    writeFileSync(csv, rows.join('\n'))
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))
  afterEach(() => client?.dispose())

  const req = (scriptPath: string, over: Record<string, unknown> = {}) => ({
    scriptPath, source: csv, timeframe: '5m' as const, params: {}, ...over
  })
  const writeScript = (name: string, body: string) => {
    const p = join(dir, name)
    writeFileSync(p, body)
    return p
  }

  it('one worker serves repeated runs: second run skips loading, edits are picked up immediately', async () => {
    client = mk()
    const a = payload(await client.run(req(ema, { start: T0 + 3600, end: T0 + 3 * 3600, params: { length: 5 } })))
    expect(a.meta.error).toBeNull()
    expect(a.meta.params).toEqual({ length: 5, color: '#3b82f6' })
    expect(a.meta.params_schema?.map((p) => p.name)).toEqual(['length', 'color'])
    expect(a.meta.load_ms).toBeGreaterThan(0)
    const times = a.overlays.lines[0].data.map((p) => p.time)
    expect(Math.min(...times)).toBeGreaterThanOrEqual(T0 + 3600)
    expect(Math.max(...times)).toBeLessThanOrEqual(T0 + 3 * 3600)

    const b = payload(await client.run(req(ema, { start: T0 + 3600, end: T0 + 3 * 3600, params: { length: 5 } })))
    expect(b.meta.load_ms).toBe(0)
    expect(b.overlays).toEqual(a.overlays)
    expect(client.starts).toBe(1)

    const s = writeScript('edit.py', "def compute(df, params):\n    return {'markers': [{'time': int(df['time'].iloc[0]), 'text': 'one'}]}\n")
    expect(payload(await client.run(req(s))).overlays.markers[0].text).toBe('one')
    writeScript('edit.py', "def compute(df, params):\n    return {'markers': [{'time': int(df['time'].iloc[0]), 'text': 'two'}]}\n")
    expect(payload(await client.run(req(s))).overlays.markers[0].text).toBe('two')
    expect(client.starts).toBe(1)
  }, 150_000)

  it('describe goes through the same worker', async () => {
    client = mk()
    const d = await client.describe(join(repoRoot, 'indicators', 'fvg.py'))
    expect(d.ok && d.data.params.map((p) => p.name)).toContain('max_zones')
    const broken = writeScript('broken.py', 'def compute(df, params:\n')
    const b = await client.describe(broken)
    expect(b.ok && b.data.error).toContain('SyntaxError')
    expect(client.starts).toBe(1)
  }, 150_000)

  it('script errors, sys.exit and runner failures: the worker survives all of them', async () => {
    client = mk()
    const bad = writeScript('bad.py', 'def compute(df, params):\n    raise ValueError("kaboom")\n')
    const e1 = payload(await client.run(req(bad)))
    expect(e1.meta.error).toContain('ValueError: kaboom')
    expect(e1.meta.error).toContain('bad.py')
    expect(e1.overlays.lines).toEqual([])

    const exits = writeScript('exits.py', 'import sys\ndef compute(df, params):\n    sys.exit(4)\n')
    expect(payload(await client.run(req(exits))).meta.error).toContain('SystemExit')

    expect(await client.run(req(join(dir, 'nope.py')))).toMatchObject({ ok: false, error: { code: 'SCRIPT_NOT_FOUND' } })
    expect(await client.run(req(ema, { source: join(dir, 'nodata.csv') }))).toMatchObject({ ok: false, error: { code: 'SOURCE_NOT_FOUND' } })
    expect(await client.run(req(ema, { timeframe: '15s' }))).toMatchObject({ ok: false, error: { code: 'PYTHON_FAILED' } })

    expect(payload(await client.run(req(ema))).meta.error).toBeNull()
    expect(client.starts).toBe(1) // never restarted
  }, 180_000)

  it('a hanging script times out ("Timed out after Ns"), the worker is restarted, the next run works', async () => {
    timeoutMs = 3000
    try {
      client = mk()
      const hang = writeScript('hang.py', 'def compute(df, params):\n    while True:\n        pass\n')
      const t0 = Date.now()
      const r = payload(await client.run(req(hang)))
      expect(r.meta.error).toMatch(/^Timed out after 3s/)
      expect(r.overlays.lines).toEqual([])
      expect(Date.now() - t0).toBeLessThan(20_000)
      // the restarted worker's start-up does not count against the 3 s run timeout
      const ok = payload(await client.run(req(ema)))
      expect(ok.meta.error).toBeNull()
      expect(client.starts).toBe(2)
    } finally {
      timeoutMs = 30_000
    }
  }, 150_000)

  it('a crashing script (os._exit) is reported, then the worker restarts on the next request', async () => {
    client = mk()
    const crash = writeScript('crash.py', 'import os\ndef compute(df, params):\n    os._exit(3)\n')
    const r = payload(await client.run(req(crash)))
    expect(r.meta.error).toContain('worker process died')
    expect(r.meta.error).toContain('exit code 3')
    const ok = payload(await client.run(req(ema)))
    expect(ok.meta.error).toBeNull()
    expect(client.starts).toBe(2)
  }, 150_000)

  it('a superseded run that finishes quickly is dropped without restarting the worker', async () => {
    client = mk()
    expect(payload(await client.run(req(ema))).meta.error).toBeNull() // warm
    const slowish = writeScript('slowish.py', 'import time\ndef compute(df, params):\n    time.sleep(0.8)\n    return {"markers": [{"time": int(df["time"].iloc[0]), "text": "OLD"}]}\n')
    const old = client.run(req(slowish))
    await new Promise((r) => setTimeout(r, 150))
    const fresh = client.run(req(ema, { params: { length: 7 } }))
    expect(await old).toMatchObject({ ok: false, error: { code: 'ABORTED' } })
    const f = payload(await fresh)
    expect(f.meta.params).toMatchObject({ length: 7 })
    expect(client.starts).toBe(1)
  }, 150_000)

  it('a superseded run that keeps running is killed after supersedeKillMs and the newest run still completes', async () => {
    supersedeKillMs = 800
    client = mk()
    expect(payload(await client.run(req(ema))).meta.error).toBeNull()
    const hang = writeScript('hang2.py', 'import time\ndef compute(df, params):\n    time.sleep(60)\n    return {}\n')
    const old = client.run(req(hang))
    await new Promise((r) => setTimeout(r, 300))
    const t0 = Date.now()
    const fresh = payload(await client.run(req(ema)))
    expect(fresh.meta.error).toBeNull()
    expect(Date.now() - t0).toBeLessThan(20_000) // not stuck behind the 60 s sleep
    expect(await old).toMatchObject({ ok: false, error: { code: 'ABORTED' } })
    expect(client.starts).toBe(2)
    supersedeKillMs = 2000
  }, 150_000)

  it('queued runs collapse: only the newest of several waiting runs executes', async () => {
    client = mk()
    expect(payload(await client.run(req(ema))).meta.error).toBeNull()
    const slow = writeScript('slow3.py', 'import time\ndef compute(df, params):\n    time.sleep(0.6)\n    return {}\n')
    const first = client.run(req(slow))
    await new Promise((r) => setTimeout(r, 100))
    const second = client.run(req(ema, { params: { length: 3 } }))
    const third = client.run(req(ema, { params: { length: 4 } }))
    const fourth = client.run(req(ema, { params: { length: 6 } }))
    expect((await first).ok).toBe(false)
    expect((await second).ok).toBe(false)
    expect((await third).ok).toBe(false)
    expect(payload(await fourth).meta.params).toMatchObject({ length: 6 })
  }, 150_000)

  describe('backtest op', () => {
    const emaCross = join(repoRoot, 'strategies', 'ema_cross.py')
    const bt = (r: Result<BacktestResultPayload>): BacktestResultPayload => {
      if (!r.ok) throw new Error(`expected ok, got ${JSON.stringify(r.error)}`)
      return r.data
    }

    it('runs a strategy from a config object on the shared worker and reports USD economics', async () => {
      client = mk()
      const a = bt(await client.backtest({
        config: { strategy: emaCross, source: csv, timeframe: '1m', params: { fast: 3, slow: 8 } }
      }))
      expect(a.meta?.error).toBeNull()
      expect(a.summary.total_trades).toBe(a.trades.length)
      expect(a.trades.length).toBeGreaterThan(0)
      expect(a.trades[0].id).toBe('T-001')
      const net = a.trades.reduce((acc, t) => acc + t.pnl, 0)
      expect(a.summary.net_pnl).toBeCloseTo(net, 6)
      const lastEq = a.equity_curve[a.equity_curve.length - 1].value
      expect(lastEq).toBeCloseTo(50_000 + net, 4)
      // second run reuses the bar cache (no load), same worker
      const b = bt(await client.backtest({
        config: { strategy: emaCross, source: csv, timeframe: '1m', params: { fast: 3, slow: 8 } }
      }))
      expect(b.meta?.load_ms).toBe(0)
      expect(b.summary).toEqual(a.summary)
      expect(client.starts).toBe(1)
    }, 150_000)

    it('runs from a config file (paths relative to it) and a strategy error is a payload, not a rejection', async () => {
      client = mk()
      const bad = writeScript('bad_strategy.py', 'raise ValueError("boom")\n')
      const cfg = join(dir, 'bt.json')
      writeFileSync(cfg, JSON.stringify({ strategy: 'bad_strategy.py', source: 'my data.csv', timeframe: '1m' }))
      const r = bt(await client.backtest({ configPath: cfg }))
      expect(bad).toContain('bad_strategy.py')
      expect(r.meta?.error).toContain('ValueError: boom')
      expect(r.trades).toEqual([])
      writeFileSync(cfg, JSON.stringify({ strategy: emaCross, source: 'my data.csv', timeframe: '1m' }))
      expect(bt(await client.backtest({ configPath: cfg })).meta?.error).toBeNull()
      expect(client.starts).toBe(1)
    }, 150_000)
  })
})
