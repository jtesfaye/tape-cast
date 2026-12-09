import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { AgentCapabilities, AgentEvent, AgentRunOptions, PermissionDecision, SendTurn } from '../../shared/agent'
import type { AgentProvider, AgentRun, Unsubscribe } from './provider'

interface PendingPermission {
  requestId: string
  resolve: (decision: PermissionDecision) => void
}

/**
 * Scripted agent for tests and `WORKSHOP_AGENT=mock`. It can stream, ask permission,
 * report a usage limit, and really edit a file so the script watcher fires.
 * Nothing here talks to Claude.
 */
export class MockProvider implements AgentProvider {
  readonly id = 'mock'
  readonly label = 'Mock agent'

  capabilities(): AgentCapabilities {
    return {
      resume: true,
      interrupt: true,
      permissions: true,
      modelPicker: true,
      effortPicker: false,
      images: true,
      models: ['mock']
    }
  }

  async detect() {
    return {
      id: this.id,
      label: this.label,
      available: true,
      version: 'mock',
      loggedIn: true,
      capabilities: this.capabilities()
    }
  }

  start(opts: AgentRunOptions): AgentRun {
    return new MockRun(opts)
  }
}

class MockRun implements AgentRun {
  readonly agentSessionId: Promise<string>
  private listeners = new Set<(event: AgentEvent) => void>()
  private timers = new Set<ReturnType<typeof setTimeout>>()
  private stopped = false
  private closed = false
  private generation = 0
  private pending: PendingPermission | null = null

  constructor(private opts: AgentRunOptions) {
    this.agentSessionId = Promise.resolve(opts.resumeId || `mock-${opts.sessionId}`)
  }

  send(turn: SendTurn): void {
    if (this.closed) return
    this.stopped = false
    const gen = ++this.generation
    const id = this.opts.resumeId || `mock-${this.opts.sessionId}`
    this.emit({ type: 'session', agentSessionId: id, model: this.opts.model || 'mock' })
    void this.play(turn.text, gen)
  }

  async interrupt(): Promise<void> {
    if (this.closed) return
    this.stopped = true
    this.generation++
    this.pending?.resolve({ allow: false, message: 'interrupted' })
    this.pending = null
    for (const t of this.timers) clearTimeout(t)
    this.timers.clear()
    this.emit({ type: 'interrupted' })
  }

  respondPermission(requestId: string, decision: PermissionDecision): void {
    if (this.pending?.requestId !== requestId) return
    const pending = this.pending
    this.pending = null
    pending.resolve(decision)
  }

  onEvent(cb: (event: AgentEvent) => void): Unsubscribe {
    this.listeners.add(cb)
    return () => this.listeners.delete(cb)
  }

  async close(): Promise<void> {
    this.closed = true
    this.stopped = true
    this.generation++
    this.pending?.resolve({ allow: false, message: 'closed' })
    this.pending = null
    for (const t of this.timers) clearTimeout(t)
    this.timers.clear()
  }

  private emit(event: AgentEvent): void {
    if (this.closed && event.type !== 'interrupted') return
    for (const cb of this.listeners) cb(event)
  }

  private wait(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const t = setTimeout(() => {
        this.timers.delete(t)
        resolve()
      }, ms)
      this.timers.add(t)
    })
  }

  private async play(text: string, gen: number): Promise<void> {
    const alive = (): boolean => gen === this.generation && !this.stopped && !this.closed
    const messageId = `mock-${Date.now()}`
    if (text.includes('[[limit]]')) {
      const resetsAt = Math.floor(Date.now() / 1000) + 2 * 3600 + 4 * 60
      this.emit({ type: 'rate_limit', status: 'rejected', resetsAt, utilization: 1 })
      this.emit({
        type: 'error',
        kind: 'usage_limit',
        message: "You've hit your 5-hour limit · resets 12:50pm (America/Chicago)",
        resetsAt
      })
      return
    }
    if (text.includes('[[auth]]')) {
      this.emit({ type: 'error', kind: 'auth', message: 'Not logged in. Run claude to log in.' })
      return
    }
    if (text.includes('[[lost]]')) {
      this.emit({ type: 'error', kind: 'protocol', message: 'No conversation found for session. It may have expired.' })
      return
    }
    if (text.includes('[[slow]]')) {
      for (const part of ['Still ', 'working ', 'on ', 'it']) {
        if (!alive()) return
        await this.wait(400)
        if (!alive()) return
        this.emit({ type: 'text_delta', messageId, text: part })
      }
      if (alive()) this.emit({ type: 'turn_done', durationMs: 1600, stopReason: 'end_turn' })
      return
    }
    const edit = /\[\[edit\]\]\s*(\S+)/.exec(text)
    if (edit) {
      const path = edit[1]
      let previous = ''
      try {
        previous = readFileSync(path, 'utf8')
      } catch {
        previous = ''
      }
      const next = `${previous.replace(/\s*$/, '')}\n# mock edit\n`
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, next)
      this.emit({ type: 'text_delta', messageId, text: `Edited \`${path}\`.\n` })
      this.emit({
        type: 'tool_use',
        id: 'mock-edit',
        name: 'Edit',
        input: { file_path: path, old_string: previous.slice(-40), new_string: '# mock edit' }
      })
      this.emit({ type: 'tool_result', id: 'mock-edit', ok: true, output: 'updated' })
      this.emit({ type: 'turn_done', durationMs: 20, stopReason: 'end_turn' })
      return
    }
    if (text.includes('[[approve]]') || text.includes('[[deny]]')) {
      const requestId = text.includes('[[deny]]') ? 'mock-deny' : 'mock-allow'
      this.emit({
        type: 'permission_request',
        requestId,
        toolUseId: 'mock-bash',
        tool: 'Bash',
        input: { command: 'curl https://example.com' },
        description: 'Run curl',
        suggestions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }]
      })
      const decision = await new Promise<PermissionDecision>((resolve) => {
        this.pending = { requestId, resolve }
      })
      if (!alive()) return
      this.emit({
        type: 'text_delta',
        messageId,
        text: decision.allow ? 'Allowed.' : `Denied.${decision.message ? ` ${decision.message}` : ''}`
      })
      this.emit({ type: 'turn_done', durationMs: 5, stopReason: decision.allow ? 'end_turn' : 'denied' })
      return
    }
    const parts = ['Here is a ', '**plan**.\n\n', '```python\n', 'def compute(df, params):\n    return {}\n', '```\n']
    for (const part of parts) {
      if (!alive()) return
      await this.wait(5)
      if (!alive()) return
      this.emit({ type: 'text_delta', messageId, text: part })
    }
    this.emit({ type: 'message_done', messageId })
    this.emit({ type: 'turn_done', durationMs: 30, costUsd: 0, stopReason: 'end_turn' })
  }
}
