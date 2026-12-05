import chokidar, { type FSWatcher } from 'chokidar'
import { stat } from 'node:fs/promises'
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
  /** `lastMtime`: mtime already reported (or present when the watch started) -> no event for unchanged files */
  private current: { id: string; target: string; seq: number; lastMtime: number } | null = null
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
    const baseline = await stat(target).then((s) => s.mtimeMs, () => 0)
    this.current = { id, target, seq: 0, lastMtime: baseline }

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
    const now = await stat(target).then((s) => s.mtimeMs, () => baseline)
    if (this.current?.id === id && now !== baseline) this.schedule(id)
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
    let mtimeMs: number
    try {
      mtimeMs = (await stat(cur.target)).mtimeMs
    } catch {
      return // mid-replace / deleted: the following 'add' will fire again
    }
    if (this.current?.id !== id) return
    // Late events for a write that predates the watch (or was already reported) are not
    // changes. (An mtime that moved *backwards* is a real replacement, e.g. restore from backup.)
    if (mtimeMs === cur.lastMtime) return
    cur.lastMtime = mtimeMs
    this.emit({
      watchId: id,
      scriptPath: cur.target,
      seq: ++cur.seq,
      detectedAt: performance.now(),
      mtimeMs,
      detectLatencyMs: Math.max(0, Date.now() - mtimeMs)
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
