import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseTradeEmbedProgress } from '../shared/tradeEmbed'
import { TradeEmbedConvertRunner, type TradeEmbedConvertCli } from './tradeEmbedConvert'
import { TradeEmbedWorkerClient } from './tradeEmbedWorker'
import { workshopCacheRoot } from './tradeEmbedPaths'

const fixtures = resolve(__dirname, 'fixtures')
const python = process.env.TRADE_EMBED_TEST_PYTHON ?? '/usr/bin/python3.12'

const mockCli: TradeEmbedConvertCli = {
  argv: (command, rest) => ['-m', 'trade_embed', command, ...rest]
}

const sampleBacktest = {
  summary: { net_pnl: 12, win_rate: 0.5, profit_factor: 1.2, max_drawdown: -3, total_trades: 2 },
  equity_curve: [],
  trades: [
    { id: 'T-001', side: 'LONG', entry_time: 1, entry_price: 1, exit_time: 2, exit_price: 2, stop_loss: null, take_profit: null, pnl: 10, tags: [] },
    { id: 'T-002', side: 'SHORT', entry_time: 3, entry_price: 2, exit_time: 4, exit_price: 1, stop_loss: null, take_profit: null, pnl: 2, tags: [] }
  ],
  meta: { script_name: 'ema_cross.py', strategy: 'ema_cross.py', error: null, timeframe: '5m' }
}

describe('parseTradeEmbedProgress', () => {
  it('reads PROGRESS done/total stage lines and ignores other stderr', () => {
    expect(parseTradeEmbedProgress('PROGRESS 2/5 encode')).toEqual({ done: 2, total: 5, stage: 'encode' })
    expect(parseTradeEmbedProgress('PROGRESS 1/5')).toEqual({ done: 1, total: 5, stage: '' })
    expect(parseTradeEmbedProgress('loading')).toBeNull()
  })
})

describe('trade-embed convert + worker (mock Python module)', () => {
  let root: string
  let runsRoot: string
  let tempDir: string
  let cacheDir: string
  let pythonPath: string | null
  let progress: { done: number; total: number; stage: string }[]
  let runner: TradeEmbedConvertRunner
  let worker: TradeEmbedWorkerClient
  const prevPath = process.env.PYTHONPATH

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'te-'))
    runsRoot = join(root, 'runs')
    tempDir = join(root, 'tmp')
    cacheDir = join(root, 'cache')
    pythonPath = python
    progress = []
    process.env.PYTHONPATH = prevPath ? `${fixtures}:${prevPath}` : fixtures
    runner = new TradeEmbedConvertRunner({
      runsRoot,
      tempDir,
      getPythonPath: () => pythonPath,
      getCacheDir: () => cacheDir,
      onProgress: (p) => progress.push(p),
      cli: mockCli
    })
    worker = new TradeEmbedWorkerClient({ getPythonPath: () => pythonPath, cli: mockCli, startTimeoutMs: 15_000, requestTimeoutMs: 10_000 })
  })

  afterEach(() => {
    worker.dispose()
    runner.dispose()
    process.env.PYTHONPATH = prevPath
    rmSync(root, { recursive: true, force: true })
    delete process.env.TRADE_EMBED_MOCK_FAIL
    delete process.env.TRADE_EMBED_MOCK_DELAY
    delete process.env.TRADE_EMBED_MOCK_NO_UMAP
  })

  it('refuses to convert when the trade-embed Python path is not set', async () => {
    pythonPath = null
    const r = await runner.convert(sampleBacktest)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.message).toMatch(/trade-embed Python path/)
  })

  it('runs convert-tapecast, streams PROGRESS stages, and stores a reopenable run', async () => {
    const r = await runner.convert(sampleBacktest, { timeframe: '5m', projectionMethod: 'pca', encoder: 'structural' })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(progress.map((p) => p.stage)).toEqual(['convert', 'encode', 'index', 'evaluate', 'project'])
    expect(progress[0]).toMatchObject({ done: 1, total: 5 })
    expect(existsSync(join(r.data.dir, 'report.json'))).toBe(true)
    expect(existsSync(join(r.data.dir, 'projection.json'))).toBe(true)
    const args = JSON.parse(readFileSync(join(r.data.dir, 'convert-args.json'), 'utf8')) as { cache: string; trade_count: number; timeframe: string }
    expect(args.cache).toBe(cacheDir)
    expect(args.trade_count).toBe(2)
    expect(args.timeframe).toBe('5m')
    const listed = await runner.listRuns()
    expect(listed).toHaveLength(1)
    expect(listed[0].id).toBe(r.data.id)
    expect(listed[0].tradeCount).toBe(2)
    expect(listed[0].strategy).toBe('ema_cross.py')
  })

  it('maps a convert failure to PYTHON_FAILED and does not keep the run dir', async () => {
    process.env.TRADE_EMBED_MOCK_FAIL = '1'
    const r = await runner.convert(sampleBacktest)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('PYTHON_FAILED')
    expect(await runner.listRuns()).toEqual([])
  })

  it('cancels an in-flight convert', async () => {
    process.env.TRADE_EMBED_MOCK_DELAY = '0.4'
    const pending = runner.convert(sampleBacktest)
    await new Promise((res) => setTimeout(res, 150))
    runner.cancel()
    const r = await pending
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('ABORTED')
  })

  it('opens a worker, speaks NDJSON, and returns the contract shapes', async () => {
    const converted = await runner.convert(sampleBacktest)
    expect(converted.ok).toBe(true)
    if (!converted.ok) return
    const opened = await worker.open(converted.data.dir)
    expect(opened.ok).toBe(true)
    expect(await worker.ping()).toEqual({ ok: true, data: { pong: true } })

    const report = await worker.report()
    expect(report.ok).toBe(true)
    if (report.ok) {
      expect(report.data.meta.spaces).toContain('vec_exec')
      expect(report.data.meta.timeframes.exec).toBe('5m')
      expect(report.data.skipped_toxicity).toBeNull()
    }

    const projection = await worker.projection({ space: 'hybrid', method: 'pca' })
    expect(projection.ok).toBe(true)
    if (projection.ok) {
      expect(projection.data.points[0]).toMatchObject({ trade_id: 'T-001', side: 'LONG' })
      expect(projection.data.clusters[0].centroid).toHaveLength(2)
    }

    const umap = await worker.projection({ space: 'exec', method: 'umap' })
    expect(umap.ok).toBe(true)

    const neighbors = await worker.neighbors({ trade_id: 'T-001', space: 'hybrid', k: 2, window_tf: '1m', bars_before: 50, bars_after: 20 })
    expect(neighbors.ok).toBe(true)
    if (neighbors.ok) {
      expect(neighbors.data.query.trade_id).toBe('T-001')
      expect(neighbors.data.query.bars[0]).toHaveLength(6)
      expect(neighbors.data.neighbors.length).toBeGreaterThan(0)
      expect(neighbors.data.neighbors[0].rank).toBe(1)
    }

    const rejected = await worker.neighbors({ trade_id: 'T-001', space: 'path' })
    expect(rejected.ok).toBe(false)
    if (!rejected.ok) expect(rejected.error.message).toMatch(/vec_path/)

    const pairs = await worker.divergentPairs({ limit: 5, space: 'hybrid' })
    expect(pairs.ok).toBe(true)
    if (pairs.ok) expect(pairs.data.pairs[0].trade_a_id).toBe('T-001')

    const windows = await worker.windows({ trade_ids: ['T-001', 'T-002'] })
    expect(windows.ok).toBe(true)
    if (windows.ok) expect(windows.data.windows.map((w) => w.trade_id)).toEqual(['T-001', 'T-002'])
  })

  it('switches runs by closing the previous worker and opening the next', async () => {
    const a = await runner.convert(sampleBacktest)
    const b = await runner.convert({ ...sampleBacktest, meta: { ...sampleBacktest.meta, script_name: 'other.py' } })
    expect(a.ok && b.ok).toBe(true)
    if (!a.ok || !b.ok) return
    expect((await worker.open(a.data.dir)).ok).toBe(true)
    const firstStarts = worker.starts
    expect((await worker.open(b.data.dir)).ok).toBe(true)
    expect(worker.starts).toBe(firstStarts + 1)
    expect(worker.activeRunDir).toBe(b.data.dir)
    const report = await worker.report()
    expect(report.ok).toBe(true)
  })

  it('returns a structured error when the worker is asked to query with no run open', async () => {
    const r = await worker.ping()
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.message).toMatch(/No Trade Embed run/)
  })
})

describe('workshopCacheRoot', () => {
  it('prefers WORKSHOP_CACHE_DIR and otherwise uses <repo>/cache', () => {
    expect(workshopCacheRoot('/repo', { WORKSHOP_CACHE_DIR: '/tmp/c' })).toBe('/tmp/c')
    expect(workshopCacheRoot('/repo', {})).toBe(join('/repo', 'cache'))
  })
})

describe('mock module is importable', () => {
  it('python can start the mock worker entry point', async () => {
    const child = spawn(python, ['-c', 'import trade_embed'], {
      env: { ...process.env, PYTHONPATH: fixtures }
    })
    const code: number = await new Promise((resolve) => child.on('close', (c) => resolve(c ?? 1)))
    expect(code).toBe(0)
  })
})
