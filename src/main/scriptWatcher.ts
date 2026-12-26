import chokidar, { type FSWatcher } from 'chokidar'
import { readFile, stat } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import type { ScriptChangeMessage } from '../shared/ipc'

/**
 * Watches ONE script at a time.
 *
 * Editors (VS Code, Cursor, Claude Code, vim, ...) often save atomically: write a temp
 * file, then rename it over the target. Watching the file itself can lose the watch on
 * such a replace, so the script's *directory* is watched (depth 0, everything but the
 * target ignored) and both 'change' and 'add' (rename-replace) count. Bursts of events
 * are debounced (default 50 ms). chokidar's own `atomic` delay is disabled so the total
 * save -> event latency stays well below 100 ms.
 */
export class ScriptWatcher {
  private watcher: FSWatcher | null = null
  private timer: NodeJS.Timeout | null = null
  /**
   * Fingerprint already reported (or present when the watch started). Some filesystems keep
   * mtime unchanged across a rapid save, so size, inode, and content also count as a change.
   */
  private current: {
    id: string
    target: string
    seq: number
    lastMtime: number
    lastSize: number
    lastIno: number
    lastContent: string
  } | null = null
  private nextId = 0

  constructor(
    private emit: (m: ScriptChangeMessage) => void,
    private debounceMs = 50,
    /** watch ids are `<prefix><n>`: several watchers (indicator + strategy) share one event channel */
    private idPrefix = 'w'
  ) {}

  get watching(): string | null {
    return this.current?.target ?? null
  }

  /** Start watching `scriptPath`, replacing any previous watch. Resolves once the watcher is ready. */
  async watch(scriptPath: string): Promise<string> {
    await this.stop()
    const target = resolve(scriptPath)
    const dir = dirname(target)
    const id = `${this.idPrefix}${++this.nextId}`
    const baseline = await fingerprint(target).catch(() => EMPTY)
    this.current = {
      id,
      target,
      seq: 0,
      lastMtime: baseline.mtimeMs,
      lastSize: baseline.size,
      lastIno: baseline.ino,
      lastContent: baseline.content
    }

    const w = chokidar.watch(dir, {
      depth: 0,
      ignoreInitial: true,
      atomic: false,
      awaitWriteFinish: false,
      ignored: (p: string) => p !== dir && p !== target
    })
    const onEvent = (p: string): void => {
      if (resolve(p) === target) this.schedule(id)
    }
    w.on('add', onEvent).on('change', onEvent)
    this.watcher = w
    await new Promise<void>((done) => {
      const t = setTimeout(done, 15_000) // never hang forever if 'ready' never comes
      w.once('ready', () => {
        clearTimeout(t)
        done()
      })
    })
    // A save that landed while the watcher was starting up would otherwise be missed.
    const now = await fingerprint(target).catch(() => EMPTY)
    if (this.current?.id === id && changed(baseline, now)) this.schedule(id)
    return id
  }

  private schedule(id: string): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      void this.fire(id)
    }, this.debounceMs)
  }

  private async fire(id: string): Promise<void> {
    const cur = this.current
    if (!cur || cur.id !== id) return
    let next: Fingerprint
    try {
      next = await fingerprint(cur.target)
    } catch {
      return // mid-replace / deleted: the following 'add' will fire again
    }
    if (this.current?.id !== id) return
    // Late events for a write that predates the watch (or was already reported) are not
    // changes. (An mtime that moved *backwards* is a real replacement, e.g. restore from backup.)
    if (!changed({ mtimeMs: cur.lastMtime, size: cur.lastSize, ino: cur.lastIno, content: cur.lastContent }, next)) return
    cur.lastMtime = next.mtimeMs
    cur.lastSize = next.size
    cur.lastIno = next.ino
    cur.lastContent = next.content
    this.emit({
      watchId: id,
      scriptPath: cur.target,
      seq: ++cur.seq,
      detectedAt: performance.now(),
      mtimeMs: next.mtimeMs,
      detectLatencyMs: Math.max(0, Date.now() - next.mtimeMs)
    })
  }

  /** Stop the watch with this id (no-op if it was already replaced). */
  async unwatch(id: string): Promise<void> {
    if (this.current?.id === id) await this.stop()
  }

  async stop(): Promise<void> {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    const w = this.watcher
    this.watcher = null
    this.current = null
    if (w) await w.close()
  }
}

interface Fingerprint {
  mtimeMs: number
  size: number
  ino: number
  content: string
}

const EMPTY: Fingerprint = { mtimeMs: 0, size: 0, ino: 0, content: '' }

async function fingerprint(path: string): Promise<Fingerprint> {
  const [st, content] = await Promise.all([stat(path), readFile(path, 'utf8')])
  return { mtimeMs: st.mtimeMs, size: st.size, ino: st.ino, content }
}

function changed(prev: Fingerprint, next: Fingerprint): boolean {
  return prev.mtimeMs !== next.mtimeMs || prev.size !== next.size || prev.ino !== next.ino || prev.content !== next.content
}
