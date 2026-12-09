import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type {
  DatasetInfo,
  LoadOptions,
  LoadProgress,
  Result,
  Timeframe,
  WorkshopErrorCode
} from '../shared/types'
import { DEFAULT_MAX_BARS } from '../shared/types'
import type { RawMarketData } from '../shared/ipc'
import { resolvePython } from './pythonPath'

export interface PythonBridgeOptions {
  repoRoot: string
  tempDir: string
  /** returns the configured interpreter path or null for the default venv */
  getPythonPath: () => string | null
  onProgress: (p: LoadProgress) => void
}

class BridgeError extends Error {
  constructor(
    public code: WorkshopErrorCode,
    message: string,
    public detail?: string
  ) {
    super(message)
  }
}

const PROGRESS_RE = /^PROGRESS (\d+)\/(\d+)\s*$/
const TAIL_BYTES = 6000

/**
 * Runs `python -m workshop.cli ...` as a child process (array args, no shell).
 * Only one request is in flight at a time: starting a new one aborts the previous.
 */
export type Slot = 'data'

export class PythonBridge {
  /** One in-flight process per slot: a new request aborts the previous one of the same slot. */
  private current = new Map<Slot, { child: ChildProcess; aborted: boolean }>()

  constructor(private opts: PythonBridgeOptions) {}

  private pythonPath(): string {
    return resolvePython(this.opts.repoRoot, this.opts.getPythonPath())
  }

  private abortSlot(slot: Slot): void {
    const cur = this.current.get(slot)
    if (!cur) return
    cur.aborted = true
    killTree(cur.child)
  }

  /** Spawn the CLI; resolves with the one-line stdout status. */
  private run(args: string[], slot: Slot = 'data'): Promise<string> {
    this.abortSlot(slot)
    const python = this.pythonPath()
    if (!existsSync(python)) {
      return Promise.reject(
        new BridgeError('SPAWN_FAILED', `Python interpreter not found: ${python}`)
      )
    }
    return new Promise((resolve, reject) => {
      const child = spawn(python, ['-m', 'workshop.cli', ...args], {
        cwd: this.opts.repoRoot,
        env: {
          ...process.env,
          PYTHONPATH: join(this.opts.repoRoot, 'python'),
          PYTHONUNBUFFERED: '1'
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: true // own process group so the multiprocessing pool can be killed too
      })
      const entry = { child, aborted: false }
      this.current.set(slot, entry)
      const release = (): void => {
        if (this.current.get(slot) === entry) this.current.delete(slot)
      }
      let stdout = ''
      let tail = ''
      let pending = ''
      child.stdout!.on('data', (d: Buffer) => (stdout += d.toString()))
      child.stderr!.on('data', (d: Buffer) => {
        pending += d.toString()
        const lines = pending.split(/\r?\n/)
        pending = lines.pop() ?? ''
        for (const line of lines) {
          const m = PROGRESS_RE.exec(line)
          if (m) {
            if (slot === 'data') this.opts.onProgress({ done: Number(m[1]), total: Number(m[2]) })
          } else tail = (tail + line + '\n').slice(-TAIL_BYTES)
        }
      })
      child.on('error', (e) => {
        release()
        reject(new BridgeError('SPAWN_FAILED', `Could not start Python: ${e.message}`))
      })
      child.on('close', (code) => {
        release()
        tail = (tail + pending).slice(-TAIL_BYTES)
        if (entry.aborted) return reject(new BridgeError('ABORTED', 'Superseded by a newer request'))
        if (code !== 0) {
          const lastLine = tail.trim().split('\n').pop() ?? ''
          return reject(
            new BridgeError('PYTHON_FAILED', lastLine || `Python exited with code ${code}`, tail.trim())
          )
        }
        resolve(stdout.trim())
      })
    })
  }

  async loadMarketData(
    source: string,
    timeframe: Timeframe,
    options: LoadOptions
  ): Promise<Result<RawMarketData>> {
    return this.wrap(async () => {
      requireSource(source)
      await mkdir(this.opts.tempDir, { recursive: true })
      const out = join(this.opts.tempDir, `load-${randomUUID()}.json`)
      const args = ['load', '--source', source, '--timeframe', timeframe, '--out', out]
      if (options.start !== undefined) args.push('--start', String(options.start))
      if (options.end !== undefined) args.push('--end', String(options.end))
      args.push('--max-bars', String(options.maxBars ?? DEFAULT_MAX_BARS))
      try {
        await this.run(args)
        return await readJson<RawMarketData>(out)
      } finally {
        await unlink(out).catch(() => undefined)
      }
    })
  }

  async getDatasetInfo(source: string): Promise<Result<DatasetInfo>> {
    return this.wrap(async () => {
      requireSource(source)
      await mkdir(this.opts.tempDir, { recursive: true })
      const out = join(this.opts.tempDir, `info-${randomUUID()}.json`)
      try {
        await this.run(['info', '--source', source, '--out', out])
        return await readJson<DatasetInfo>(out)
      } finally {
        await unlink(out).catch(() => undefined)
      }
    })
  }

  private async wrap<T>(fn: () => Promise<T>): Promise<Result<T>> {
    try {
      return { ok: true, data: await fn() }
    } catch (e) {
      if (e instanceof BridgeError) {
        return { ok: false, error: { code: e.code, message: e.message, detail: e.detail } }
      }
      return { ok: false, error: { code: 'UNKNOWN', message: e instanceof Error ? e.message : String(e) } }
    }
  }

  dispose(): void {
    for (const slot of [...this.current.keys()]) this.abortSlot(slot)
  }
}

function requireSource(source: string): void {
  if (!existsSync(source)) {
    throw new BridgeError(
      'SOURCE_NOT_FOUND',
      `Dataset not found: ${source}. If it is on an external drive, make sure the drive is mounted.`
    )
  }
}

async function readJson<T>(path: string): Promise<T> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T
  } catch (e) {
    throw new BridgeError('BAD_OUTPUT', `Could not read Python output: ${(e as Error).message}`)
  }
}

function killTree(child: ChildProcess): void {
  if (child.pid === undefined) return
  try {
    process.kill(-child.pid, 'SIGTERM')
  } catch {
    child.kill('SIGTERM')
  }
}
