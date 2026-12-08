import type { TerminalExitEvent, TerminalSessionInfo } from '../shared/ipc'

export interface PtyHandle {
  pid: number
  write(data: string): void
  resize(cols: number, rows: number): void
  kill(): void
  onData(cb: (data: string) => void): void
  onExit(cb: (e: { exitCode: number; signal?: number }) => void): void
}

export interface PtySpawnOptions {
  cols: number
  rows: number
  cwd: string
  env: NodeJS.ProcessEnv
}

export type PtySpawn = (file: string, args: string[], opts: PtySpawnOptions) => PtyHandle

export interface ShellSpec {
  file: string
  args: string[]
  cwd: string
  env: NodeJS.ProcessEnv
}

const MAX_SESSIONS = 4
const MAX_WRITE = 1_000_000

/** Columns and rows a pty will accept. Non-finite input falls back to 80×24. */
export function clampPtySize(cols: number, rows: number): { cols: number; rows: number } {
  const c = Number.isFinite(cols) ? Math.round(cols) : 80
  const r = Number.isFinite(rows) ? Math.round(rows) : 24
  return { cols: Math.min(500, Math.max(2, c)), rows: Math.min(200, Math.max(1, r)) }
}

/**
 * Pty sessions owned by the main process. The renderer only ever sees ids and byte streams;
 * it cannot choose the executable. `close` kills the pty (and, via SIGHUP, the process group).
 */
export class TerminalSessions {
  private seq = 0
  private readonly sessions = new Map<string, { pty: PtyHandle; info: TerminalSessionInfo }>()

  constructor(
    private readonly spawn: PtySpawn,
    private readonly resolve: () => ShellSpec,
    private readonly hooks: {
      onData: (id: string, data: string) => void
      onExit: (ev: TerminalExitEvent) => void
    }
  ) {}

  open(cols: number, rows: number): TerminalSessionInfo {
    if (this.sessions.size >= MAX_SESSIONS) {
      throw new Error(`Too many terminal sessions (max ${MAX_SESSIONS})`)
    }
    const size = clampPtySize(cols, rows)
    const spec = this.resolve()
    let pty: PtyHandle
    try {
      pty = this.spawn(spec.file, spec.args, { cols: size.cols, rows: size.rows, cwd: spec.cwd, env: spec.env })
    } catch (e) {
      const detail = e instanceof Error ? e.message : String(e)
      throw new Error(`Could not start ${spec.file}: ${detail}`)
    }
    const id = `t${++this.seq}`
    const info: TerminalSessionInfo = { id, cwd: spec.cwd, shell: spec.file, cols: size.cols, rows: size.rows, pid: pty.pid }
    this.sessions.set(id, { pty, info })
    pty.onData((data) => {
      if (this.sessions.has(id)) this.hooks.onData(id, data)
    })
    pty.onExit((e) => {
      const gone = this.sessions.get(id)
      this.sessions.delete(id)
      if (gone) this.hooks.onExit({ id, exitCode: e.exitCode ?? 0, signal: e.signal ?? null })
    })
    return info
  }

  write(id: string, data: string): boolean {
    const session = this.sessions.get(id)
    if (!session || typeof data !== 'string' || data.length === 0 || data.length > MAX_WRITE) return false
    session.pty.write(data)
    return true
  }

  resize(id: string, cols: number, rows: number): boolean {
    const session = this.sessions.get(id)
    if (!session) return false
    const size = clampPtySize(cols, rows)
    session.info.cols = size.cols
    session.info.rows = size.rows
    session.pty.resize(size.cols, size.rows)
    return true
  }

  close(id: string): boolean {
    const session = this.sessions.get(id)
    if (!session) return false
    this.sessions.delete(id)
    try {
      session.pty.kill()
    } catch {
      // already dead
    }
    return true
  }

  closeAll(): void {
    for (const id of [...this.sessions.keys()]) this.close(id)
  }

  has(id: string): boolean {
    return this.sessions.has(id)
  }
}
