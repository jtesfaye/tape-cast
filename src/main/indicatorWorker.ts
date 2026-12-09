import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join } from 'node:path'
import type {
  BacktestConfig,
  BacktestResultPayload,
  IndicatorOutputPayload,
  Result,
  RunBacktestRequest,
  RunIndicatorRequest,
  ScriptDescription,
  WorkshopErrorCode
} from '../shared/types'
import { DEFAULT_MAX_BARS } from '../shared/types'
import { resolvePython } from './pythonPath'

export type SpawnFn = (cmd: string, args: string[], opts: SpawnOptions) => ChildProcess

export interface IndicatorWorkerOptions {
  repoRoot: string
  /** interpreter from settings, null = the repo venv (bin/python or Scripts/python.exe) */
  getPythonPath: () => string | null
  /** per-run timeout (settings: indicatorTimeoutSec) */
  getTimeoutMs: () => number
  /** per-backtest timeout (settings: backtestTimeoutSec); default 4x the indicator timeout */
  getBacktestTimeoutMs?: () => number
  /** a superseded run that has not finished after this long gets its worker killed + restarted */
  supersedeKillMs?: number
  /** bound on Python start-up (until the worker says "ready"); default 60 s */
  startTimeoutMs?: number
  spawnFn?: SpawnFn
  log?: (msg: string) => void
}

type Op = 'run' | 'describe' | 'backtest'

interface Task {
  id: number
  op: Op
  body: Record<string, unknown>
  scriptPath: string
  settle: (outcome: Outcome) => void
  settled: boolean
  superseded: boolean
  timer: ReturnType<typeof setTimeout> | null
  killTimer: ReturnType<typeof setTimeout> | null
  startedAt: number
}

type Outcome =
  | { kind: 'response'; ok: true; result: unknown }
  | { kind: 'response'; ok: false; error: { type?: string; message?: string; traceback?: string } }
  | { kind: 'timeout'; seconds: number }
  | { kind: 'crash'; code: number | null; signal: NodeJS.Signals | null; stderrTail: string }
  | { kind: 'superseded' }
  | { kind: 'spawn-failed'; message: string }

const TAIL_BYTES = 6000
const START_TIMEOUT_MS = 60_000

/**
 * Persistent Python indicator worker (`python -m workshop.cli worker`), started lazily and kept alive.
 *
 * Protocol: newline-delimited JSON on stdin/stdout, request ids, stderr = logs (see
 * python/workshop/indicators/worker.py). Requests are sent one at a time; later ones wait in a queue here,
 * so killing the worker only ever affects the request that is executing.
 *
 * Robustness:
 *  - per-run timeout -> kill + restart, resolve with an error payload ("Timed out after Ns");
 *  - worker death (os._exit, segfault, OOM) -> error payload, restart on the next request;
 *  - supersede: a newer `run` drops older queued runs; if one is already executing it is allowed to finish
 *    (its result is discarded). If it is still running after `supersedeKillMs` (default 2 s) the worker is
 *    killed and restarted so the newest run is not stuck behind it.
 */
export class IndicatorWorkerClient {
  private child: ChildProcess | null = null
  private current: Task | null = null
  private queue: Task[] = []
  private nextId = 0
  private stderrTail = ''
  private buf = ''
  private disposed = false
  /** the current worker process has printed its "ready" line (imports done) */
  private ready = false
  /** number of worker processes started so far (tests / diagnostics) */
  starts = 0

  constructor(private opts: IndicatorWorkerOptions) {}

  private log(msg: string): void {
    this.opts.log?.(`[indicator-worker] ${msg}`)
  }

  // ---------------------------------------------------------------- public API

  /** Run a script. Script errors, timeouts and worker crashes resolve with `meta.error`; only runner failures are `ok:false`. */
  run(req: RunIndicatorRequest): Promise<Result<IndicatorOutputPayload>> {
    const pre = this.precheck(req.scriptPath, req.source)
    if (pre) return Promise.resolve(pre)
    const body = {
      script: req.scriptPath,
      source: req.source,
      timeframe: req.timeframe,
      start: req.start,
      end: req.end,
      max_bars: req.maxBars ?? DEFAULT_MAX_BARS,
      params: req.params ?? {}
    }
    return this.submit('run', req.scriptPath, body).then((o): Result<IndicatorOutputPayload> => {
      switch (o.kind) {
        case 'response':
          if (o.ok) return { ok: true, data: o.result as IndicatorOutputPayload }
          return failure(o.error)
        case 'timeout':
          return errorPayload(req.scriptPath, `Timed out after ${o.seconds}s: the indicator script did not finish, so it was stopped and the worker restarted.`, o.seconds * 1000)
        case 'crash':
          return errorPayload(req.scriptPath, crashMessage(o), 0)
        case 'superseded':
          return { ok: false, error: { code: 'ABORTED', message: 'Superseded by a newer run' } }
        case 'spawn-failed':
          return { ok: false, error: { code: 'SPAWN_FAILED', message: o.message } }
      }
    })
  }

  /**
   * Run a backtest on the worker (bars come from the same in-memory cache as indicator runs). `{configPath}` reads
   * the JSON config like `workshop.cli backtest run --config` does (relative strategy/source paths resolve next to
   * the file); `{config}` takes it as is. Strategy errors, timeouts and worker crashes resolve with `meta.error`
   * and an empty result; only config/runner failures are `ok:false`.
   */
  async backtest(req: RunBacktestRequest): Promise<Result<BacktestResultPayload>> {
    let config: BacktestConfig
    if ('configPath' in req) {
      try {
        const raw = JSON.parse(await readFile(req.configPath, 'utf8')) as BacktestConfig
        const base = dirname(req.configPath)
        const next = (p: unknown): unknown => (typeof p === 'string' && !isAbsolute(p) && existsSync(join(base, p)) ? join(base, p) : p)
        config = { ...raw, strategy: next(raw.strategy) as string, source: next(raw.source) as string }
      } catch (e) {
        const missing = (e as NodeJS.ErrnoException).code === 'ENOENT'
        return {
          ok: false,
          error: {
            code: missing ? 'SCRIPT_NOT_FOUND' : 'UNKNOWN',
            message: missing ? `Backtest config not found: ${req.configPath}` : `Could not read the backtest config: ${(e as Error).message}`
          }
        }
      }
    } else {
      config = req.config
    }
    if (typeof config?.strategy !== 'string' || typeof config?.source !== 'string') {
      return { ok: false, error: { code: 'UNKNOWN', message: 'Backtest config needs "strategy" and "source" paths' } }
    }
    const pre = this.precheck(config.strategy, config.source)
    if (pre) return pre
    const body = { config: { ...config, max_bars: config.max_bars ?? DEFAULT_MAX_BARS } }
    return this.submit('backtest', config.strategy, body).then((o): Result<BacktestResultPayload> => {
      switch (o.kind) {
        case 'response':
          return o.ok ? { ok: true, data: o.result as BacktestResultPayload } : failure(o.error)
        case 'timeout':
          return backtestErrorPayload(config.strategy, `Timed out after ${o.seconds}s: the backtest did not finish, so it was stopped and the worker restarted.`)
        case 'crash':
          return backtestErrorPayload(config.strategy, crashMessage(o).replace('indicator worker', 'worker').replace('the script', 'the strategy'))
        case 'superseded':
          return { ok: false, error: { code: 'ABORTED', message: 'Superseded by a newer backtest' } }
        case 'spawn-failed':
          return { ok: false, error: { code: 'SPAWN_FAILED', message: o.message } }
      }
    })
  }

  describe(scriptPath: string): Promise<Result<ScriptDescription>> {
    const pre = this.precheck(scriptPath, null)
    if (pre) return Promise.resolve(pre as Result<ScriptDescription>)
    return this.submit('describe', scriptPath, { script: scriptPath }).then((o): Result<ScriptDescription> => {
      const name = basename(scriptPath)
      switch (o.kind) {
        case 'response':
          return o.ok ? { ok: true, data: o.result as ScriptDescription } : failure(o.error)
        case 'timeout':
          return { ok: true, data: { script_name: name, params: [], error: `Timed out after ${o.seconds}s while importing the script.` } }
        case 'crash':
          return { ok: true, data: { script_name: name, params: [], error: crashMessage(o) } }
        case 'superseded':
          return { ok: false, error: { code: 'ABORTED', message: 'Superseded' } }
        case 'spawn-failed':
          return { ok: false, error: { code: 'SPAWN_FAILED', message: o.message } }
      }
    })
  }

  /** Start the worker in the background so the first real run does not pay for Python start-up. */
  warmUp(): void {
    if (this.disposed || this.child) return
    try {
      this.ensureChild()
    } catch (e) {
      this.log(`warm-up failed: ${(e as Error).message}`)
    }
  }

  dispose(): void {
    this.disposed = true
    for (const t of [this.current, ...this.queue]) if (t) this.clearTimers(t)
    const c = this.child
    this.child = null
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

  // ---------------------------------------------------------------- internals

  private precheck(scriptPath: string, source: string | null): Result<never> | null {
    if (!existsSync(scriptPath)) {
      return { ok: false, error: { code: 'SCRIPT_NOT_FOUND', message: `Script not found: ${scriptPath}` } }
    }
    if (source !== null && !existsSync(source)) {
      return {
        ok: false,
        error: {
          code: 'SOURCE_NOT_FOUND',
          message: `Dataset not found: ${source}. If it is on an external drive, make sure the drive is mounted.`
        }
      }
    }
    return null
  }

  private submit(op: Op, scriptPath: string, body: Record<string, unknown>): Promise<Outcome> {
    return new Promise<Outcome>((resolve) => {
      if (this.disposed) return resolve({ kind: 'spawn-failed', message: 'Indicator worker is shut down' })
      const task: Task = {
        id: ++this.nextId, op, body, scriptPath, settled: false, superseded: false,
        timer: null, killTimer: null, startedAt: 0,
        settle: (o) => {
          if (task.settled) return
          task.settled = true
          this.clearTimers(task)
          resolve(o)
        }
      }
      if (op === 'run' || op === 'backtest') {
        // a newer run (of the same kind) replaces anything that has not started yet ...
        this.queue = this.queue.filter((q) => {
          if (q.op !== op) return true
          q.settle({ kind: 'superseded' })
          return false
        })
        // ... and an executing run is told to finish whenever it can (result dropped), with a kill deadline
        const cur = this.current
        if (cur && cur.op === op && !cur.superseded) {
          cur.superseded = true
          cur.settle({ kind: 'superseded' })
          const ms = this.opts.supersedeKillMs ?? 2000
          cur.killTimer = setTimeout(() => {
            if (this.current === cur) {
              this.log(`superseded run still executing after ${ms}ms: restarting worker`)
              this.killWorker()
            }
          }, ms)
        }
      }
      this.queue.push(task)
      this.pump()
    })
  }

  private clearTimers(t: Task): void {
    if (t.timer) clearTimeout(t.timer)
    if (t.killTimer) clearTimeout(t.killTimer)
    t.timer = t.killTimer = null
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
    task.startedAt = Date.now()
    // The run timeout excludes Python start-up: until the worker is ready only a generous start-up bound applies.
    this.armTimer(task)
    try {
      child.stdin!.write(JSON.stringify({ id: task.id, op: task.op, ...task.body }) + '\n')
    } catch (e) {
      this.log(`write failed: ${(e as Error).message}`) // the exit handler settles the task
    }
  }

  private armTimer(task: Task): void {
    if (task.timer) clearTimeout(task.timer)
    const configured =
      task.op === 'backtest' ? (this.opts.getBacktestTimeoutMs?.() ?? this.opts.getTimeoutMs() * 4) : this.opts.getTimeoutMs()
    const timeoutMs = Math.max(1000, configured)
    const ms = this.ready ? timeoutMs : Math.max(timeoutMs, this.opts.startTimeoutMs ?? START_TIMEOUT_MS)
    task.timer = setTimeout(() => this.onTimeout(task, Math.round(ms / 1000)), ms)
  }

  private onTimeout(task: Task, seconds: number): void {
    if (this.current !== task) return
    this.log(`run timed out after ${seconds}s: killing worker`)
    task.settle({ kind: 'timeout', seconds })
    this.killWorker()
  }

  /** Kill the worker now and detach it; the next pump starts a fresh one. */
  private killWorker(): void {
    const c = this.child
    const cur = this.current
    this.child = null
    this.current = null
    this.buf = ''
    if (cur) {
      this.clearTimers(cur)
      cur.settle({ kind: 'superseded' }) // no-op if it was already settled (timeout/superseded)
    }
    if (c) killTree(c, 'SIGKILL')
    queueMicrotask(() => this.pump())
  }

  private ensureChild(): ChildProcess {
    if (this.child) return this.child
    const python = resolvePython(this.opts.repoRoot, this.opts.getPythonPath())
    if (!existsSync(python)) throw new Error(`Python interpreter not found: ${python}`)
    const spawnFn = this.opts.spawnFn ?? (spawn as SpawnFn)
    const child = spawnFn(python, ['-m', 'workshop.cli', 'worker'], {
      cwd: this.opts.repoRoot,
      env: { ...process.env, PYTHONPATH: join(this.opts.repoRoot, 'python'), PYTHONUNBUFFERED: '1' },
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: true
    })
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
    child.stdin?.on('error', () => undefined) // EPIPE when the worker dies; the exit handler reports it
    child.on('error', (e) => this.onExit(child, null, null, e.message))
    child.on('exit', (code, signal) => this.onExit(child, code, signal))
    this.log(`started worker (#${this.starts})`)
    return child
  }

  private onStdout(child: ChildProcess, chunk: string): void {
    if (child !== this.child) return // a worker we already killed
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
      if (cur && !cur.settled && cur.timer) this.armTimer(cur) // start-up is over: the run's own clock starts now
      return
    }
    if (msg.event) return
    const task = this.current
    if (!task || msg.id !== task.id) return // late answer of something we gave up on
    this.current = null
    if (!task.settled) {
      task.settle(
        msg.ok ? { kind: 'response', ok: true, result: msg.result } : { kind: 'response', ok: false, error: msg.error ?? {} }
      )
    } // else: superseded -> result dropped
    this.clearTimers(task)
    this.pump()
  }

  private onExit(child: ChildProcess, code: number | null, signal: NodeJS.Signals | null, spawnError?: string): void {
    if (child !== this.child) return // intentionally killed earlier
    this.child = null
    this.buf = ''
    const cur = this.current
    this.current = null
    const tail = this.stderrTail
    this.log(`worker exited (code ${code}, signal ${signal})${spawnError ? `: ${spawnError}` : ''}`)
    if (cur) {
      this.clearTimers(cur)
      cur.settle(
        spawnError
          ? { kind: 'spawn-failed', message: `Could not start Python: ${spawnError}` }
          : { kind: 'crash', code, signal, stderrTail: tail }
      )
    }
    this.pump() // restarts the worker for whatever is queued
  }
}

function failure(e: { type?: string; message?: string; traceback?: string }): Result<never> {
  const msg = e.message ?? 'worker error'
  let code: WorkshopErrorCode = 'PYTHON_FAILED'
  if (e.type === 'FileNotFoundError') code = /script not found/.test(msg) ? 'SCRIPT_NOT_FOUND' : 'SOURCE_NOT_FOUND'
  return { ok: false, error: { code, message: msg, detail: e.traceback } }
}

function crashMessage(o: { code: number | null; signal: NodeJS.Signals | null; stderrTail: string }): string {
  const how = o.signal ? `signal ${o.signal}` : `exit code ${o.code}`
  const tail = o.stderrTail.trim()
  return (
    `The indicator worker process died (${how}) while running the script. ` +
    `It will be restarted on the next run. A script that calls os._exit(), crashes native code or runs out of memory does this.` +
    (tail ? `\n\n${tail}` : '')
  )
}

/** Backtest error payload (strategy failed / timed out / worker died): empty result, traceback in meta.error. */
function backtestErrorPayload(strategyPath: string, message: string): Result<BacktestResultPayload> {
  return {
    ok: true,
    data: {
      summary: { net_pnl: 0, win_rate: 0, profit_factor: null, max_drawdown: 0, total_trades: 0 },
      equity_curve: [],
      trades: [],
      meta: { strategy: null, script_name: basename(strategyPath), error: message }
    }
  }
}

/** Error payload in the same shape as a script error, so the UI shows it like one. */
function errorPayload(scriptPath: string, message: string, executionMs: number): Result<IndicatorOutputPayload> {
  return {
    ok: true,
    data: {
      meta: { script_name: basename(scriptPath), execution_ms: executionMs, error: message },
      overlays: { lines: [], zones: [], horizontal_levels: [], markers: [] }
    }
  }
}

function killTree(child: ChildProcess, signal: NodeJS.Signals): void {
  if (child.pid === undefined) return
  try {
    process.kill(-child.pid, signal) // its own process group (detached)
  } catch {
    try {
      child.kill(signal)
    } catch {
      /* already gone */
    }
  }
}
