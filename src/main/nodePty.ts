import { createRequire } from 'node:module'
import type { PtyHandle, PtySpawn, PtySpawnOptions } from './terminalSessions'

// `fromFile` is a real file inside the app (package.json). esbuild bundles the main process to CJS, where
// `import.meta.url` is empty, so the native addon is resolved from the app directory instead.

interface PtyNative {
  pid: number
  write(data: string): void
  resize(cols: number, rows: number): void
  kill(signal?: string): void
  onData?: (cb: (data: string) => void) => void
  onExit?: (cb: (e: { exitCode: number; signal?: number }) => void) => void
  on?: (event: string, cb: (...args: unknown[]) => void) => void
}

interface PtyModule {
  spawn(file: string, args: string[], opts: PtySpawnOptions & { name?: string; encoding?: string | null }): PtyNative
}

export function nodePtyLoadError(message: string): string {
  return (
    `Could not load the terminal (node-pty): ${message}. ` +
    'From the repo run `npm run rebuild:native`. On macOS, install the Xcode command line tools first (`xcode-select --install`). ' +
    'Electron stays at 39.8.10; node-pty has to be compiled for that runtime, not the system Node.'
  )
}

function subscribe(pty: PtyNative, event: 'data' | 'exit', cb: (...args: never[]) => void): void {
  const method = event === 'data' ? pty.onData : pty.onExit
  if (typeof method === 'function') {
    method.call(pty, cb as never)
    return
  }
  if (typeof pty.on === 'function') {
    pty.on(event, cb as (...args: unknown[]) => void)
    return
  }
  throw new Error(`node-pty has no "${event}" listener`)
}

/** Load node-pty (external native module) and adapt it to {@link PtySpawn}. */
export function tryLoadNodePtySpawn(fromFile: string): { ok: true; spawn: PtySpawn } | { ok: false; error: string } {
  try {
    const pty = createRequire(fromFile)('node-pty') as PtyModule
    const spawn: PtySpawn = (file, args, opts) => {
      const child = pty.spawn(file, args, { ...opts, name: 'xterm-256color', encoding: 'utf8' })
      const handle: PtyHandle = {
        pid: child.pid,
        write: (data) => child.write(data),
        resize: (cols, rows) => child.resize(cols, rows),
        kill: () => child.kill(),
        onData: (cb) => subscribe(child, 'data', cb as never),
        onExit: (cb) => subscribe(child, 'exit', cb as never)
      }
      return handle
    }
    return { ok: true, spawn }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    return { ok: false, error: nodePtyLoadError(message) }
  }
}
