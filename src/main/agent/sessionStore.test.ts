import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { newSessionMeta } from '../../shared/agent'
import { SessionStore, workshopPaths } from './sessionStore'

function storeAt(now = 1_700_000_000_000) {
  const root = mkdtempSync(join(tmpdir(), 'sess-'))
  const paths = workshopPaths(root)
  return { root, store: new SessionStore(paths, () => now) }
}

describe('session store', () => {
  it('writes atomically, reloads, and turns a running session into interrupted', () => {
    const { root, store } = storeAt()
    const meta = { ...newSessionMeta('11111111-1111-1111-1111-111111111111', 10, 'mock', 'ask'), status: 'running' as const }
    store.save({ schemaVersion: 1, meta, messages: [{ id: 'u', role: 'user', createdAt: 10, blocks: [{ type: 'text', text: 'hello' }] }] }, true)
    const again = new SessionStore(workshopPaths(root), () => 20)
    const loaded = again.read(meta.id)
    expect(loaded?.meta.status).toBe('interrupted')
    expect(loaded?.messages.some((m) => m.role === 'notice' && m.kind === 'interrupted')).toBe(true)
    expect(again.list()).toHaveLength(1)
  })

  it('moves a corrupt file aside and still starts', () => {
    const { root, store } = storeAt()
    const meta = newSessionMeta('22222222-2222-2222-2222-222222222222', 10, 'mock', 'ask')
    store.save({ schemaVersion: 1, meta, messages: [] }, true)
    writeFileSync(join(root, '.workshop', 'sessions', `${meta.id}.json`), '{')
    const again = new SessionStore(workshopPaths(root), () => 30)
    expect(again.list()).toEqual([])
    expect(readFileSync(join(root, '.workshop', 'sessions', `${meta.id}.json.corrupt`), 'utf8')).toBe('{')
  })

  it('deletes to trash, restores, searches message text, and purges old trash', () => {
    const now = Date.now()
    const { root, store } = storeAt(now)
    const meta = newSessionMeta('33333333-3333-3333-3333-333333333333', now, 'mock', 'ask')
    meta.title = 'EMA zones'
    store.save(
      {
        schemaVersion: 1,
        meta,
        messages: [{ id: 'm', role: 'user', createdAt: now, blocks: [{ type: 'text', text: 'look at the fair value gap' }] }]
      },
      true
    )
    expect(store.search('value gap')[0]?.field).toBe('message')
    expect(store.search('EMA')[0]?.field).toBe('title')
    store.trash(meta.id)
    expect(store.list()).toEqual([])
    expect(store.restore(meta.id)?.meta.title).toBe('EMA zones')
    store.trash(meta.id)
    const old = new SessionStore(workshopPaths(root), () => now + 31 * 24 * 60 * 60 * 1000)
    expect(old.list()).toEqual([])
    expect(old.restore(meta.id)).toBeNull()
  })
})
