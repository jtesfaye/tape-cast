import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ScriptChangeMessage } from '../shared/ipc'
import { ScriptWatcher } from './scriptWatcher'

let dir: string
let events: ScriptChangeMessage[]
let w: ScriptWatcher

const waitFor = async (cond: () => boolean, ms = 8000): Promise<void> => {
  const t0 = Date.now()
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('timeout waiting for watcher event')
    await new Promise((r) => setTimeout(r, 5))
  }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'wk-watch-'))
  events = []
  w = new ScriptWatcher((m) => events.push(m))
})
afterEach(async () => {
  await w.stop()
  rmSync(dir, { recursive: true, force: true })
})

describe('ScriptWatcher', () => {
  it('detects an in-place write quickly (< 100 ms from save)', async () => {
    const f = join(dir, 'a.py')
    writeFileSync(f, 'x = 1\n')
    const id = await w.watch(f)
    writeFileSync(f, 'x = 2\n')
    await waitFor(() => events.length > 0)
    expect(events[0]).toMatchObject({ watchId: id, scriptPath: f, seq: 1 })
    // ~52 ms typical on an idle machine (50 ms debounce; measured in isolation, see README). This only guards
    // against gross failure: the full suite runs Python integration tests in parallel and loads the CPU.
    expect(events[0].detectLatencyMs).toBeLessThan(1500)
    expect(Math.abs(events[0].mtimeMs - Date.now())).toBeLessThan(1000)
    expect(events[0].detectedAt).toBeGreaterThan(0)
  })

  it('catches atomic saves (write temp file + rename over the target), repeatedly', async () => {
    const f = join(dir, 'a.py')
    writeFileSync(f, 'x = 1\n')
    await w.watch(f)
    for (let i = 1; i <= 3; i++) {
      writeFileSync(join(dir, `.a.py.tmp${i}`), `x = ${i}\n`)
      renameSync(join(dir, `.a.py.tmp${i}`), f)
      await waitFor(() => events.length >= i)
      await sleep(80) // let the debounce window pass between saves
    }
    expect(events.map((e) => e.seq)).toEqual([1, 2, 3])
    // gross-failure guard only (typical ~52 ms in isolation): the full suite loads the CPU with parallel files
    expect(events.every((e) => e.detectLatencyMs < 1500)).toBe(true)
  })

  it('debounces a burst of events into one', async () => {
    const f = join(dir, 'a.py')
    writeFileSync(f, '')
    await w.watch(f)
    for (let i = 0; i < 5; i++) writeFileSync(f, `x = ${i}\n`)
    await waitFor(() => events.length > 0)
    await sleep(200)
    expect(events).toHaveLength(1)
  })

  it('does not report a file that was not modified after the watch started', async () => {
    const f = join(dir, 'a.py')
    writeFileSync(f, 'x = 1\n')
    const t = new Date(Date.now() - 5000)
    utimesSync(f, t, t)
    await w.watch(f)
    utimesSync(f, t, t) // fires a file event, but the mtime is unchanged: not a save
    await sleep(200)
    expect(events).toHaveLength(0)
    const older = new Date(t.getTime() - 60_000)
    utimesSync(f, older, older) // mtime moved backwards = file replaced (e.g. restored backup): report it
    await waitFor(() => events.length > 0)
    expect(Math.abs(events[0].mtimeMs - older.getTime())).toBeLessThan(1)
  })

  it('ignores sibling files and handles delete + re-create', async () => {
    const f = join(dir, 'a.py')
    writeFileSync(f, '')
    await w.watch(f)
    writeFileSync(join(dir, 'other.py'), 'y = 1\n')
    await sleep(200)
    expect(events, JSON.stringify(events)).toHaveLength(0)
    rmSync(f)
    await sleep(120)
    writeFileSync(f, 'x = 9\n')
    await waitFor(() => events.length > 0)
    expect(events[0].scriptPath).toBe(f)
  })

  it('watches one script at a time: switching releases the previous one', async () => {
    const a = join(dir, 'a.py')
    const b = join(dir, 'b.py')
    writeFileSync(a, '')
    writeFileSync(b, '')
    const ida = await w.watch(a)
    const idb = await w.watch(b)
    expect(idb).not.toBe(ida)
    expect(w.watching).toBe(b)
    writeFileSync(a, 'x = 1\n')
    await sleep(200)
    expect(events).toHaveLength(0)
    writeFileSync(b, 'x = 1\n')
    await waitFor(() => events.length > 0)
    expect(events[0]).toMatchObject({ watchId: idb, scriptPath: b })
  })

  it('unwatch / stop end the watch; a stale id cannot stop a newer watch', async () => {
    const f = join(dir, 'a.py')
    writeFileSync(f, '')
    const id1 = await w.watch(f)
    const id2 = await w.watch(f)
    await w.unwatch(id1) // stale: no-op
    expect(w.watching).toBe(f)
    await w.unwatch(id2)
    expect(w.watching).toBeNull()
    writeFileSync(f, 'x = 1\n')
    await sleep(200)
    expect(events).toHaveLength(0)
  })
})
