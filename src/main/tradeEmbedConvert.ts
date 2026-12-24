import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { Result, WorkshopErrorCode } from '../shared/types'
import {
  parseTradeEmbedProgress,
  type TradeEmbedConvertOptions,
  type TradeEmbedProgress,
  type TradeEmbedRunInfo
} from '../shared/tradeEmbed'
import type { SpawnFn } from './indicatorWorker'

const TAIL_BYTES = 8000

export interface TradeEmbedConvertCli {
  /** Build argv after the interpreter. Default: `-m trade_embed <cmd> ...`. */
  argv: (command: 'convert-tapecast' | 'worker', rest: string[]) => string[]
}

export const DEFAULT_TRADE_EMBED_CLI: TradeEmbedConvertCli = {
  argv: (command, rest) => ['-m', 'trade_embed', command, ...rest]
}

export interface TradeEmbedConvertOptionsInternal {
  runsRoot: string
  tempDir: string
  getPythonPath: () => string | null
  getCacheDir: () => string
  onProgress: (p: TradeEmbedProgress) => void
  spawnFn?: SpawnFn
  cli?: TradeEmbedConvertCli
  log?: (msg: string) => void
}

interface Sidecar {
  id: string
  createdAt: number
  tradeCount: number | null
  strategy: string | null
  timeframe: string | null
}

export class TradeEmbedConvertRunner {
  private current: { child: ChildProcess; aborted: boolean } | null = null

  constructor(private opts: TradeEmbedConvertOptionsInternal) {}

  private log(msg: string): void {
    this.opts.log?.(`[trade-embed-convert] ${msg}`)
  }

  cancel(): void {
    const cur = this.current
    if (!cur) return
    cur.aborted = true
    killTree(cur.child)
  }

  dispose(): void {
    this.cancel()
  }

  async convert(backtest: unknown, options: TradeEmbedConvertOptions = {}): Promise<Result<TradeEmbedRunInfo>> {
    const python = this.opts.getPythonPath()
    if (!python) {
      return fail(
        'SPAWN_FAILED',
        'Set the trade-embed Python path first. trade-embed uses its own virtualenv, separate from this app.'
      )
    }
    if (!existsSync(python)) {
      return fail('SPAWN_FAILED', `trade-embed Python interpreter not found: ${python}`)
    }

    this.cancel()
    await mkdir(this.opts.tempDir, { recursive: true })
    await mkdir(this.opts.runsRoot, { recursive: true })

    const runId = makeRunId()
    const runDir = join(this.opts.runsRoot, runId)
    this.log(`convert ${runId} -> ${runDir}`)
    const backtestPath = join(this.opts.tempDir, `backtest-${runId}.json`)
    mkdirSync(runDir, { recursive: true })

    try {
      await writeFile(backtestPath, JSON.stringify(backtest ?? {}), 'utf8')
      const cache = this.opts.getCacheDir()
      const args = this.buildConvertArgs(backtestPath, cache, runDir, options)
      await this.spawnConvert(python, args)
      const info = await this.writeSidecar(runId, runDir, backtest, options)
      return { ok: true, data: info }
    } catch (e) {
      await rm(runDir, { recursive: true, force: true }).catch(() => undefined)
      if (e instanceof ConvertError) return { ok: false, error: { code: e.code, message: e.message, detail: e.detail } }
      return fail('UNKNOWN', e instanceof Error ? e.message : String(e))
    } finally {
      await rm(backtestPath, { force: true }).catch(() => undefined)
    }
  }

  async listRuns(): Promise<TradeEmbedRunInfo[]> {
    if (!existsSync(this.opts.runsRoot)) return []
    const names = await readdir(this.opts.runsRoot, { withFileTypes: true })
    const runs: TradeEmbedRunInfo[] = []
    for (const ent of names) {
      if (!ent.isDirectory()) continue
      const info = await this.readRun(ent.name)
      if (info) runs.push(info)
    }
    runs.sort((a, b) => b.createdAt - a.createdAt)
    return runs
  }

  async readRun(id: string): Promise<TradeEmbedRunInfo | null> {
    if (!isSafeRunId(id)) return null
    const dir = join(this.opts.runsRoot, id)
    if (!existsSync(join(dir, 'report.json'))) return null
    const sidecar = readSidecar(dir)
    let tradeCount = sidecar?.tradeCount ?? null
    let createdAt = sidecar?.createdAt ?? 0
    if (tradeCount === null || !createdAt) {
      try {
        const report = JSON.parse(await readFile(join(dir, 'report.json'), 'utf8')) as {
          meta?: { trade_count?: number; created_at?: string | number }
        }
        if (tradeCount === null && typeof report.meta?.trade_count === 'number') tradeCount = report.meta.trade_count
        if (!createdAt) createdAt = parseCreatedAt(report.meta?.created_at) ?? Date.now()
      } catch {
        if (!createdAt) createdAt = Date.now()
      }
    }
    return toInfo(id, dir, {
      id,
      createdAt,
      tradeCount,
      strategy: sidecar?.strategy ?? null,
      timeframe: sidecar?.timeframe ?? null
    })
  }

  runDir(id: string): string | null {
    if (!isSafeRunId(id)) return null
    const dir = join(this.opts.runsRoot, id)
    return existsSync(dir) ? dir : null
  }

  private buildConvertArgs(
    backtestPath: string,
    cache: string,
    runDir: string,
    options: TradeEmbedConvertOptions
  ): string[] {
    const rest = ['--backtest', backtestPath, '--cache', cache, '--out-dir', runDir]
    if (options.projectionMethod) rest.push('--projection-method', options.projectionMethod)
    if (options.encoder) rest.push('--encoder', options.encoder)
    if (options.pooling) rest.push('--pooling', options.pooling)
    if (options.timeframe) rest.push('--timeframe', options.timeframe)
    if (options.instrument) rest.push('--instrument', options.instrument)
    if (options.combo) rest.push('--combo', options.combo)
    if (options.partialBars) rest.push('--partial-bars')
    const cli = this.opts.cli ?? DEFAULT_TRADE_EMBED_CLI
    return cli.argv('convert-tapecast', rest)
  }

  private spawnConvert(python: string, args: string[]): Promise<void> {
    return new Promise((resolve, reject) => {
      const spawnFn = this.opts.spawnFn ?? (spawn as SpawnFn)
      const child = spawnFn(python, args, {
        cwd: this.opts.runsRoot,
        env: { ...process.env, PYTHONUNBUFFERED: '1' },
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: true
      } as SpawnOptions)
      const entry = { child, aborted: false }
      this.current = entry
      let tail = ''
      let pending = ''
      child.stderr?.setEncoding('utf8')
      child.stderr?.on('data', (d: string) => {
        pending += d
        const lines = pending.split(/\r?\n/)
        pending = lines.pop() ?? ''
        for (const line of lines) {
          const progress = parseTradeEmbedProgress(line)
          if (progress) this.opts.onProgress(progress)
          else if (line.trim()) tail = (tail + line + '\n').slice(-TAIL_BYTES)
        }
      })
      child.stdout?.setEncoding('utf8')
      child.stdout?.on('data', () => undefined)
      child.on('error', (e) => {
        if (this.current === entry) this.current = null
        reject(new ConvertError('SPAWN_FAILED', `Could not start trade-embed Python: ${e.message}`))
      })
      child.on('close', (code) => {
        if (this.current === entry) this.current = null
        tail = (tail + pending).slice(-TAIL_BYTES)
        if (entry.aborted) return reject(new ConvertError('ABORTED', 'Trade Embed indexing was cancelled'))
        if (code !== 0) {
          const last = tail.trim().split('\n').pop() ?? ''
          return reject(new ConvertError('PYTHON_FAILED', last || `trade-embed convert exited with code ${code}`, tail.trim()))
        }
        resolve()
      })
    })
  }

  private async writeSidecar(
    runId: string,
    runDir: string,
    backtest: unknown,
    options: TradeEmbedConvertOptions
  ): Promise<TradeEmbedRunInfo> {
    const bt = backtest && typeof backtest === 'object' ? (backtest as Record<string, unknown>) : {}
    const trades = Array.isArray(bt.trades) ? bt.trades : []
    const meta = bt.meta && typeof bt.meta === 'object' ? (bt.meta as Record<string, unknown>) : {}
    const sidecar: Sidecar = {
      id: runId,
      createdAt: Date.now(),
      tradeCount: trades.length,
      strategy: typeof meta.script_name === 'string' ? meta.script_name : typeof meta.strategy === 'string' ? meta.strategy : null,
      timeframe: options.timeframe ?? (typeof meta.timeframe === 'string' ? meta.timeframe : null)
    }
    await writeFile(join(runDir, 'workshop-run.json'), JSON.stringify(sidecar, null, 2), 'utf8')
    return toInfo(runId, runDir, sidecar)
  }
}

class ConvertError extends Error {
  constructor(
    public code: WorkshopErrorCode,
    message: string,
    public detail?: string
  ) {
    super(message)
  }
}

function fail(code: WorkshopErrorCode, message: string, detail?: string): Result<never> {
  return { ok: false, error: { code, message, detail } }
}

function makeRunId(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const stamp = `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}-${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`
  return `${stamp}-${randomUUID().slice(0, 8)}`
}

export function isSafeRunId(id: string): boolean {
  return /^[A-Za-z0-9._-]{1,80}$/.test(id)
}

function readSidecar(dir: string): Sidecar | null {
  try {
    const raw = JSON.parse(readFileSync(join(dir, 'workshop-run.json'), 'utf8')) as Sidecar
    if (!raw || typeof raw !== 'object') return null
    return raw
  } catch {
    return null
  }
}

function parseCreatedAt(v: string | number | undefined): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v < 1e12 ? v * 1000 : v
  if (typeof v === 'string') {
    const t = Date.parse(v)
    return Number.isFinite(t) ? t : null
  }
  return null
}

function toInfo(id: string, dir: string, s: Sidecar): TradeEmbedRunInfo {
  const when = new Date(s.createdAt).toISOString().replace('T', ' ').slice(0, 19)
  const bits = [s.strategy, s.timeframe, s.tradeCount !== null ? `${s.tradeCount} trades` : null].filter(Boolean)
  return {
    id,
    dir,
    createdAt: s.createdAt,
    tradeCount: s.tradeCount,
    strategy: s.strategy,
    timeframe: s.timeframe,
    label: bits.length ? `${when} · ${bits.join(' · ')}` : `${when} · ${id}`
  }
}

function killTree(child: ChildProcess): void {
  if (child.pid === undefined) return
  try {
    process.kill(-child.pid, 'SIGTERM')
  } catch {
    try {
      child.kill('SIGTERM')
    } catch {
      /* already gone */
    }
  }
}
