// Spawns the real Python runner through PythonBridge (no Electron needed).
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { PythonBridge } from './pythonBridge'

const repoRoot = resolve(__dirname, '../..')
const hasPython = existsSync(join(repoRoot, '.venv', 'bin', 'python'))

describe.skipIf(!hasPython)('PythonBridge indicator wiring (real Python)', () => {
  let dir: string
  let csv: string
  let bridge: PythonBridge
  const T0 = Date.UTC(2024, 2, 1, 14, 0, 0) / 1000

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'wk-bridge-'))
    csv = join(dir, 'my data.csv') // space in the path on purpose
    const rows = ['time,open,high,low,close,volume']
    for (let i = 0; i < 300; i++) {
      const c = 100 + Math.sin(i / 10) * 5
      rows.push(`${T0 + i * 60},${c - 0.1},${c + 0.4},${c - 0.4},${c},10`)
    }
    writeFileSync(csv, rows.join('\n'))
    bridge = new PythonBridge({ repoRoot, tempDir: join(dir, 'tmp'), getPythonPath: () => null, onProgress: () => undefined })
  })
  afterAll(() => {
    bridge.dispose()
    rmSync(dir, { recursive: true, force: true })
  })

  const ema = join(repoRoot, 'indicators', 'ema.py')

  it('runs a script on exactly the requested window and returns the spec 4.1 payload', async () => {
    const start = T0 + 60 * 60 // 1h after the first bar
    const r = await bridge.runIndicator({
      scriptPath: ema, source: csv, timeframe: '5m', start, end: T0 + 3 * 3600, maxBars: 1000, params: { length: 5 }
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const { meta, overlays } = r.data
    expect(meta.error).toBeNull()
    expect(meta.params).toEqual({ length: 5, color: '#3b82f6' })
    expect(meta.params_schema?.map((p) => p.name)).toEqual(['length', 'color'])
    expect(meta.timeframe).toBe('5m')
    const t = overlays.lines[0].data.map((p) => p.time)
    expect(overlays.lines[0].name).toBe('5 EMA')
    expect(Math.min(...t)).toBeGreaterThanOrEqual(start)
    expect(Math.max(...t)).toBeLessThanOrEqual(T0 + 3 * 3600)
    expect(t.every((x) => x % 300 === 0)).toBe(true) // 5m bars
  }, 30_000)

  it('script errors come back as meta.error (ok:true), runner failures as ok:false', async () => {
    const bad = join(dir, 'bad.py')
    writeFileSync(bad, 'def compute(df, params):\n    raise ValueError("kaboom")\n')
    const r = await bridge.runIndicator({ scriptPath: bad, source: csv, timeframe: '1m', params: {} })
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.data.meta.error).toContain('ValueError: kaboom')
      expect(r.data.meta.error).toContain('bad.py')
      expect(r.data.overlays.lines).toEqual([])
    }
    const missing = await bridge.runIndicator({ scriptPath: join(dir, 'nope.py'), source: csv, timeframe: '1m', params: {} })
    expect(missing).toMatchObject({ ok: false, error: { code: 'SCRIPT_NOT_FOUND' } })
    const noData = await bridge.runIndicator({ scriptPath: ema, source: join(dir, 'nodata.csv'), timeframe: '1m', params: {} })
    expect(noData).toMatchObject({ ok: false, error: { code: 'SOURCE_NOT_FOUND' } })
    const tf = await bridge.runIndicator({ scriptPath: ema, source: csv, timeframe: '15s', params: {} })
    expect(tf).toMatchObject({ ok: false, error: { code: 'PYTHON_FAILED' } })
  }, 60_000)

  it('describeScript reports PARAMS; a syntax error is reported in `error`', async () => {
    const d = await bridge.describeScript(join(repoRoot, 'indicators', 'fvg.py'))
    expect(d.ok && d.data.error).toBeNull()
    expect(d.ok && d.data.params.map((p) => p.name)).toContain('max_zones')
    const broken = join(dir, 'broken.py')
    writeFileSync(broken, 'def compute(df, params:\n')
    const b = await bridge.describeScript(broken)
    expect(b.ok && b.data.error).toContain('SyntaxError')
  }, 60_000)

  it('a new indicator run aborts the in-flight one (and never touches data loads)', async () => {
    const slow = join(dir, 'slow.py')
    writeFileSync(slow, 'import time\ndef compute(df, params):\n    time.sleep(20)\n    return {}\n')
    const first = bridge.runIndicator({ scriptPath: slow, source: csv, timeframe: '1m', params: {} })
    await new Promise((r) => setTimeout(r, 2500)) // let python start and enter compute
    const t0 = Date.now()
    const second = await bridge.runIndicator({ scriptPath: ema, source: csv, timeframe: '1m', params: {} })
    expect(second.ok).toBe(true)
    const a = await first
    expect(a).toMatchObject({ ok: false, error: { code: 'ABORTED' } })
    expect(Date.now() - t0).toBeLessThan(15_000) // the 20 s sleep was killed, not awaited
  }, 60_000)
})
