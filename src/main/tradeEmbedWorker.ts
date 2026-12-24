import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { existsSync } from 'node:fs'
import type { Result, WorkshopErrorCode } from '../shared/types'
import type {
  TradeEmbedDivergentPairs,
  TradeEmbedDivergentQuery,
  TradeEmbedNeighborQuery,
  TradeEmbedNeighbors,
  TradeEmbedProjection,
  TradeEmbedProjectionQuery,
  TradeEmbedReport,
  TradeEmbedWindows,
  TradeEmbedWindowsQuery
} from '../shared/tradeEmbed'
import type { SpawnFn } from './indicatorWorker'
import { DEFAULT_TRADE_EMBED_CLI, type TradeEmbedConvertCli } from './tradeEmbedConvert'

const TAIL_BYTES = 6000
const START_TIMEOUT_MS = 60_000
const REQUEST_TIMEOUT_MS = 60_000

export interface TradeEmbedWorkerOptions {
  getPythonPath: () => string | null
  spawnFn?: SpawnFn
  cli?: TradeEmbedConvertCli
  log?: (msg: string) => void
  startTimeoutMs?: number
  requestTimeoutMs?: number
}

type Outcome =
  | { kind: 'response'; ok: true; result: unknown }
  | { kind: 'response'; ok: false; error: { type?: string; message?: string; traceback?: string } }
  | { kind: 'timeout'; seconds: number }
  | { kind: 'crash'; code: number | null; signal: NodeJS.Signals | null; stderrTail: string }
  | { kind: 'spawn-failed'; message: string }
  | { kind: 'closed' }

interface Task {
  id: number
  op: string
  body: Record<string, unknown>
  settle: (o: Outcome) => void
  settled: boolean
  timer: ReturnType<typeof setTimeout> | null
}

/**
 * Persistent `python -m trade_embed worker --run-dir <dir>` process.
 * NDJSON on stdin/stdout, same framing as IndicatorWorkerClient: ready event, then
 * `{id, op, ...}` requests and `{id, ok, result|error}` replies.
 */
export class TradeEmbedWorkerClient {
  private child: ChildProcess | null = null
  private current: Task | null = null
  private queue: Task[] = []
  private nextId = 0
  private stderrTail = ''
  private buf = ''
  private disposed = false
  private ready = false
  private runDir: string | null = null
  starts = 0

  constructor(private opts: TradeEmbedWorkerOptions) {}

  get activeRunDir(): string | null {
    return this.runDir
  }

  private log(msg: string): void {
    this.opts.log?.(`[trade-embed-worker] ${msg}`)
  }

  async open(runDir: string): Promise<Result<{ runDir: string; pid: number | null }>> {
    if (this.disposed) return fail('SPAWN_FAILED', 'Trade Embed worker is shut down')
    if (!existsSync(runDir)) return fail('SOURCE_NOT_FOUND', `Trade Embed run not found: ${runDir}`)
    if (this.runDir === runDir && this.child && this.ready) {
      return { ok: true, data: { runDir, pid: this.child.pid ?? null } }
    }
    this.close()
    this.runDir = runDir
    try {
      this.ensureChild()
    } catch (e) {
      this.runDir = null
      return fail('SPAWN_FAILED', (e as Error).message)
    }
    const ready = await this.waitReady()
    if (!ready.ok) {
      this.close()
      return ready
    }
    return { ok: true, data: { runDir, pid: this.child?.pid ?? null } }
  }

  close(): void {
    const c = this.child
    this.child = null
    this.ready = false
    this.buf = ''
    this.runDir = null
    for (const t of [this.current, ...this.queue]) {
      if (!t) continue
      this.clearTimer(t)
      t.settle({ kind: 'closed' })
    }
    this.current = null
    this.queue = []
    if (c) {
      try {
        c.stdin?.write(JSON.stringify({ id: -1, op: 'shutdown' }) + '\n')
      } catch {
        /* already gone */
      }
      killTree(c, 'SIGKILL')
    }
  }

  dispose(): void {
    this.disposed = true
    this.close()
  }

  ping(): Promise<Result<{ pong: true }>> {
    return this.request('ping', {})
  }

  report(): Promise<Result<TradeEmbedReport>> {
    return this.request('report', {})
  }

  projection(query: TradeEmbedProjectionQuery = {}): Promise<Result<TradeEmbedProjection>> {
    return this.request('projection', {
      space: query.space ?? 'hybrid',
      method: query.method ?? 'pca'
    })
  }

  neighbors(query: TradeEmbedNeighborQuery): Promise<Result<TradeEmbedNeighbors>> {
    return this.request('neighbors', {
      trade_id: query.trade_id,
      space: query.space ?? 'hybrid',
      k: query.k ?? 8,
      filters: query.filters ?? {},
      window_tf: query.window_tf ?? '1m',
      bars_before: query.bars_before ?? 50,
      bars_after: query.bars_after ?? 20
    })
  }

  divergentPairs(query: TradeEmbedDivergentQuery = {}): Promise<Result<TradeEmbedDivergentPairs>> {
    return this.request('divergent_pairs', {
      limit: query.limit ?? 20,
      space: query.space ?? 'hybrid'
    })
  }

  windows(query: TradeEmbedWindowsQuery): Promise<Result<TradeEmbedWindows>> {
    return this.request('windows', {
      trade_ids: query.trade_ids,
      window_tf: query.window_tf ?? '1m',
      bars_before: query.bars_before ?? 50,
      bars_after: query.bars_after ?? 20
    })
  }

  private request<T>(op: string, body: Record<string, unknown>): Promise<Result<T>> {
    if (this.disposed) return Promise.resolve(fail('SPAWN_FAILED', 'Trade Embed worker is shut down'))
    if (!this.runDir) return Promise.resolve(fail('UNKNOWN', 'No Trade Embed run is open'))
    return this.submit(op, body).then((o): Result<T> => {
      switch (o.kind) {
        case 'response':
          return o.ok ? { ok: true, data: o.result as T } : failure(o.error)
        case 'timeout':
          return fail('PYTHON_FAILED', `Trade Embed worker timed out after ${o.seconds}s`)
        case 'crash':
          return fail('PYTHON_FAILED', crashMessage(o), o.stderrTail.trim() || undefined)
        case 'spawn-failed':
          return fail('SPAWN_FAILED', o.message)
        case 'closed':
          return fail('ABORTED', 'Trade Embed worker was closed')
      }
    })
  }

  private submit(op: string, body: Record<string, unknown>): Promise<Outcome> {
    return new Promise((resolve) => {
      const task: Task = {
        id: ++this.nextId,
        op,
        body,
        settled: false,
        timer: null,
        settle: (o) => {
          if (task.settled) return
          task.settled = true
          this.clearTimer(task)
          resolve(o)
        }
      }
      this.queue.push(task)
      this.pump()
    })
  }

  private pump(): void {
    if (this.current || this.disposed) return
    const task = this.queue.shift()
    if (!task) return
    let child: ChildProcess
    try {
      child = this.ensureChild()
    } catch (e) {
      task.settle({ kind: 'spawn-failed', message: (e as Error).message })
      return this.pump()
    }
    this.current = task
    this.armTimer(task)
    try {
      child.stdin!.write(JSON.stringify({ id: task.id, op: task.op, ...task.body }) + '\n')
    } catch (e) {
      this.log(`write failed: ${(e as Error).message}`)
    }
  }

  private armTimer(task: Task): void {
    this.clearTimer(task)
    const requestMs = Math.max(1000, this.opts.requestTimeoutMs ?? REQUEST_TIMEOUT_MS)
    const ms = this.ready ? requestMs : Math.max(requestMs, this.opts.startTimeoutMs ?? START_TIMEOUT_MS)
    task.timer = setTimeout(() => this.onTimeout(task, Math.round(ms / 1000)), ms)
  }

  private onTimeout(task: Task, seconds: number): void {
    if (this.current !== task) return
    this.log(`request timed out after ${seconds}s: killing worker`)
    task.settle({ kind: 'timeout', seconds })
    this.killWorker()
  }

  private killWorker(): void {
    const c = this.child
    const cur = this.current
    this.child = null
    this.current = null
    this.ready = false
    this.buf = ''
    if (cur) {
      this.clearTimer(cur)
      cur.settle({ kind: 'closed' })
    }
    if (c) killTree(c, 'SIGKILL')
    queueMicrotask(() => this.pump())
  }

  private ensureChild(): ChildProcess {
    if (this.child) return this.child
    const python = this.opts.getPythonPath()
    if (!python) throw new Error('Set the trade-embed Python path first. trade-embed uses its own virtualenv, separate from this app.')
    if (!existsSync(python)) throw new Error(`trade-embed Python interpreter not found: ${python}`)
    if (!this.runDir) throw new Error('No Trade Embed run is open')
    const spawnFn = this.opts.spawnFn ?? (spawn as SpawnFn)
    const cli = this.opts.cli ?? DEFAULT_TRADE_EMBED_CLI
    const child = spawnFn(python, cli.argv('worker', ['--run-dir', this.runDir]), {
      cwd: this.runDir,
      env: { ...process.env, PYTHONUNBUFFERED: '1' },
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: true
    } as SpawnOptions)
    this.child = child
    this.starts++
    this.ready = false
    this.buf = ''
    this.stderrTail = ''
    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (d: string) => this.onStdout(child, d))
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (d: string) => {
      this.stderrTail = (this.stderrTail + d).slice(-TAIL_BYTES)
    })
    child.stdin?.on('error', () => undefined)
    child.on('error', (e) => this.onExit(child, null, null, e.message))
    child.on('exit', (code, signal) => this.onExit(child, code, signal))
    this.log(`started worker (#${this.starts}) for ${this.runDir}`)
    return child
  }

  private waitReady(): Promise<Result<{ pid: number | null }>> {
    if (this.ready) return Promise.resolve({ ok: true, data: { pid: this.child?.pid ?? null } })
    return new Promise((resolve) => {
      const started = Date.now()
      const limit = this.opts.startTimeoutMs ?? START_TIMEOUT_MS
      const tick = (): void => {
        if (this.ready) return resolve({ ok: true, data: { pid: this.child?.pid ?? null } })
        if (!this.child) {
          return resolve(fail('SPAWN_FAILED', `Trade Embed worker exited before ready.${this.stderrTail ? `\n\n${this.stderrTail.trim()}` : ''}`))
        }
        if (Date.now() - started > limit) {
          this.close()
          return resolve(fail('PYTHON_FAILED', `Trade Embed worker did not become ready within ${Math.round(limit / 1000)}s`))
        }
        setTimeout(tick, 20)
      }
      tick()
    })
  }

  private onStdout(child: ChildProcess, chunk: string): void {
    if (child !== this.child) return
    this.buf += chunk
    let nl: number
    while ((nl = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, nl)
      this.buf = this.buf.slice(nl + 1)
      if (line.trim()) this.onLine(line)
    }
  }

  private onLine(line: string): void {
    let msg: { id?: number; ok?: boolean; result?: unknown; error?: Record<string, string>; event?: string }
    try {
      msg = JSON.parse(line)
    } catch {
      this.log(`ignoring non-JSON line from worker: ${line.slice(0, 120)}`)
      return
    }
    if (msg.event === 'ready') {
      this.ready = true
      const cur = this.current
      if (cur && !cur.settled && cur.timer) this.armTimer(cur)
      return
    }
    if (msg.event) return
    const task = this.current
    if (!task || msg.id !== task.id) return
    this.current = null
    if (!task.settled) {
      task.settle(msg.ok ? { kind: 'response', ok: true, result: msg.result } : { kind: 'response', ok: false, error: msg.error ?? {} })
    }
    this.clearTimer(task)
    this.pump()
  }

  private onExit(child: ChildProcess, code: number | null, signal: NodeJS.Signals | null, spawnError?: string): void {
    if (child !== this.child) return
    this.child = null
    this.ready = false
    this.buf = ''
    const cur = this.current
    this.current = null
    const tail = this.stderrTail
    this.log(`worker exited (code ${code}, signal ${signal})${spawnError ? `: ${spawnError}` : ''}`)
    if (cur) {
      this.clearTimer(cur)
      cur.settle(spawnError ? { kind: 'spawn-failed', message: `Could not start Python: ${spawnError}` } : { kind: 'crash', code, signal, stderrTail: tail })
    }
    this.pump()
  }

  private clearTimer(t: Task): void {
    if (t.timer) clearTimeout(t.timer)
    t.timer = null
  }
}

function fail(code: WorkshopErrorCode, message: string, detail?: string): Result<never> {
  return { ok: false, error: { code, message, detail } }
}

function failure(e: { type?: string; message?: string; traceback?: string }): Result<never> {
  return { ok: false, error: { code: 'PYTHON_FAILED', message: e.message ?? 'worker error', detail: e.traceback } }
}

function crashMessage(o: { code: number | null; signal: NodeJS.Signals | null; stderrTail: string }): string {
  const how = o.signal ? `signal ${o.signal}` : `exit code ${o.code}`
  const tail = o.stderrTail.trim()
  return `The Trade Embed worker process died (${how}). It will be restarted on the next request.` + (tail ? `\n\n${tail}` : '')
}

function killTree(child: ChildProcess, signal: NodeJS.Signals): void {
  if (child.pid === undefined) return
  try {
    process.kill(-child.pid, signal)
  } catch {
    try {
      child.kill(signal)
    } catch {
      /* already gone */
    }
  }
}
