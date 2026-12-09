import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { EMPTY_CHIPS, type AgentSync } from '../../shared/agent'
import { ClaudeCodeProvider, type ClaudeSpawn } from './ClaudeCodeProvider'
import { MockProvider } from './MockProvider'
import { SessionManager } from './sessionManager'
import { EventEmitter } from 'node:events'

function manager(root = mkdtempSync(join(tmpdir(), 'chat-'))) {
  const syncs: AgentSync[] = []
  const mock = new MockProvider()
  const mgr = new SessionManager({
    workspaceRoot: root,
    providerFor: () => mock,
    defaultProvider: 'mock',
    getAllowedTools: () => ['Read'],
    getPermissionMode: () => 'ask',
    syncDelayMs: 0,
    idleMs: 60_000,
    onSync: (s) => syncs.push(s)
  })
  return { root, mgr, syncs }
}

describe('session manager + mock provider', () => {
  it('streams a turn, persists it, and reloads the transcript', async () => {
    const { root, mgr } = manager()
    const session = mgr.create()
    mgr.send({ sessionId: session.id, text: 'explain the indicator', chips: EMPTY_CHIPS, contextText: '', attachments: [] })
    await new Promise((r) => setTimeout(r, 80))
    const live = mgr.load(session.id)
    expect(live?.messages.some((m) => m.role === 'assistant')).toBe(true)
    const text = JSON.stringify(live?.messages)
    expect(text).toContain('def compute')
    const again = new SessionManager({
      workspaceRoot: root,
      providerFor: () => new MockProvider(),
      defaultProvider: 'mock',
      getAllowedTools: () => ['Read'],
      getPermissionMode: () => 'ask',
      syncDelayMs: 0
    })
    expect(again.load(session.id)?.meta.title.startsWith('explain')).toBe(true)
    expect(again.load(session.id)?.messages.length).toBeGreaterThan(1)
  })

  it('round-trips allow and deny, and a usage limit keeps the draft text in the transcript', async () => {
    const { mgr } = manager()
    const session = mgr.create()
    mgr.send({ sessionId: session.id, text: '[[approve]] please', chips: EMPTY_CHIPS, contextText: '', attachments: [] })
    await new Promise((r) => setTimeout(r, 20))
    expect(mgr.load(session.id)?.meta.status).toBe('awaiting-approval')
    const pending = JSON.stringify(mgr.load(session.id)?.messages)
    expect(pending).toContain('"state":"pending"')
    mgr.respondPermission(session.id, 'mock-allow', { allow: true, remember: true })
    await new Promise((r) => setTimeout(r, 20))
    expect(JSON.stringify(mgr.load(session.id)?.messages)).toContain('Allowed.')

    mgr.send({ sessionId: session.id, text: '[[deny]] no', chips: EMPTY_CHIPS, contextText: '', attachments: [] })
    await new Promise((r) => setTimeout(r, 20))
    mgr.respondPermission(session.id, 'mock-deny', { allow: false, message: 'nope' })
    mgr.respondPermission(session.id, 'mock-deny', { allow: true })
    await new Promise((r) => setTimeout(r, 20))
    const after = JSON.stringify(mgr.load(session.id)?.messages)
    expect(after).toContain('Denied.')
    expect(after).toContain('"state":"denied"')

    mgr.send({ sessionId: session.id, text: '[[limit]]', chips: EMPTY_CHIPS, contextText: '', attachments: [] })
    await new Promise((r) => setTimeout(r, 20))
    expect(mgr.list().usage.errorKind).toBe('usage_limit')
    expect(mgr.load(session.id)?.messages.some((m) => m.role === 'user' && JSON.stringify(m).includes('[[limit]]'))).toBe(true)
  })

  it('stop interrupts a slow turn and the session can send again', async () => {
    const { mgr } = manager()
    const session = mgr.create()
    mgr.send({ sessionId: session.id, text: '[[slow]]', chips: EMPTY_CHIPS, contextText: '', attachments: [] })
    await mgr.interrupt(session.id)
    expect(mgr.load(session.id)?.meta.status).toBe('interrupted')
    mgr.send({ sessionId: session.id, text: 'next', chips: EMPTY_CHIPS, contextText: '', attachments: [] })
    await new Promise((r) => setTimeout(r, 80))
    expect(mgr.load(session.id)?.meta.status).toBe('idle')
  })

  it('deletes the provider process', async () => {
    const { mgr } = manager()
    const session = mgr.create()
    mgr.send({ sessionId: session.id, text: 'hi', chips: EMPTY_CHIPS, contextText: '', attachments: [] })
    await new Promise((r) => setTimeout(r, 40))
    expect(mgr.openRunCount()).toBe(1)
    await mgr.delete(session.id)
    expect(mgr.openRunCount()).toBe(0)
    await mgr.shutdown()
    expect(mgr.openRunCount()).toBe(0)
  })
})

describe('ClaudeCodeProvider process cleanup', () => {
  it('kills the child on close and never leaves it running', async () => {
    let pid = 0
    const spawnFn: ClaudeSpawn = () => {
      const spawned = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: ['pipe', 'pipe', 'pipe'] })
      pid = spawned.pid ?? 0
      return spawned
    }
    const provider = new ClaudeCodeProvider({
      spawn: spawnFn,
      locate: () => process.execPath,
      platform: 'linux',
      interruptMs: 30
    })
    const run = provider.start({
      sessionId: 's',
      cwd: tmpdir(),
      permission: { mode: 'ask', allowedTools: ['Read'] }
    })
    run.send({ text: 'hi' })
    await new Promise((r) => setTimeout(r, 50))
    expect(pid).toBeGreaterThan(0)
    await run.close()
    await new Promise((r) => setTimeout(r, 50))
    let alive = true
    try {
      process.kill(pid, 0)
    } catch {
      alive = false
    }
    expect(alive).toBe(false)
  })

  it('writes an allow and ignores a second reply and an unknown request', async () => {
    const stdout = new EventEmitter()
    const writes: string[] = []
    const fake = {
      pid: 1,
      killed: false,
      stdin: { write: (s: string) => writes.push(s) },
      stdout,
      stderr: new EventEmitter(),
      kill: () => undefined,
      on: () => fake
    }
    const provider = new ClaudeCodeProvider({
      spawn: () => fake as unknown as ChildProcess,
      locate: () => '/usr/bin/claude',
      platform: 'linux'
    })
    const run = provider.start({
      sessionId: 's',
      cwd: tmpdir(),
      permission: { mode: 'ask', allowedTools: ['Read'] }
    })
    const seen: string[] = []
    run.onEvent((e) => seen.push(e.type))
    run.send({ text: 'hi' })
    stdout.emit(
      'data',
      JSON.stringify({
        type: 'control_request',
        request_id: 'req_1',
        request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'curl' }, tool_use_id: 't' }
      }) + '\n'
    )
    run.respondPermission('req_1', { allow: true })
    run.respondPermission('req_1', { allow: false })
    run.respondPermission('nope', { allow: true })
    const replies = writes.filter((w) => w.includes('control_response'))
    expect(replies).toHaveLength(1)
    expect(replies[0]).toContain('"behavior":"allow"')
    expect(seen).toContain('permission_request')
    await run.close()
  })
})
