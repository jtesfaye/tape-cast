import { existsSync, mkdirSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  AGENT_SCHEMA_VERSION,
  EMPTY_USAGE,
  IDLE_CLOSE_MS,
  MAX_CONCURRENT_TURNS,
  newSessionMeta,
  type AgentDetectResult,
  type AgentEvent,
  type AgentSync,
  type ChatAttachment,
  type ChatMessage,
  type ChatSession,
  type PermissionDecision,
  type PermissionMode,
  type SendMessageRequest,
  type SessionFile,
  type SessionList,
  type SessionOptionsPatch,
  type UsageSnapshot
} from '../../shared/agent'
import { isEditTool, toolPath } from '../../shared/diff'
import {
  appendUser,
  applyMeta,
  autoTitle,
  emptyTranscript,
  reduceEvent,
  removeQueued,
  resolvePermission,
  summaryOf,
  transcriptFrom,
  type TranscriptState
} from '../../shared/transcript'
import { isContextLostMessage } from './normalizer'
import type { AgentRun } from './provider'
import { newId, SessionStore, workshopPaths, type StorePaths } from './sessionStore'
import { resolveInsideWorkspace } from './workspacePath'

interface Live {
  meta: ChatSession
  state: TranscriptState
  run: AgentRun | null
  unsub: (() => void) | null
  idle: ReturnType<typeof setTimeout> | null
  restart: boolean
}

export interface SessionManagerOptions {
  workspaceRoot: string
  providerFor: (id: string) => AgentProviderLike
  defaultProvider?: string
  getAllowedTools: () => string[]
  getPermissionMode: () => PermissionMode
  now?: () => number
  idleMs?: number
  maxConcurrent?: number
  syncDelayMs?: number
  onSync?: (sync: AgentSync) => void
  onSessions?: (list: SessionList) => void
  openExternal?: (url: string) => Promise<void>
  store?: SessionStore
}

interface AgentProviderLike {
  detect?: () => Promise<AgentDetectResult>
  start(opts: {
    sessionId: string
    cwd: string
    resumeId?: string
    model?: string
    effort?: string
    permission: { mode: PermissionMode; allowedTools: string[] }
  }): AgentRun
}

/**
 * Owns chat sessions, provider processes, and the `.workshop` store.
 * At most `maxConcurrent` turns run at once (default 3). Pending approvals are denied on shutdown.
 */
export class SessionManager {
  private lives = new Map<string, Live>()
  private usage: UsageSnapshot = { ...EMPTY_USAGE }
  private pendingSync = new Set<string>()
  private syncTimer: ReturnType<typeof setTimeout> | null = null
  readonly store: SessionStore
  readonly paths: StorePaths
  private readonly now: () => number
  private readonly idleMs: number
  private readonly maxConcurrent: number
  private readonly syncDelayMs: number

  constructor(private opts: SessionManagerOptions) {
    this.paths = workshopPaths(opts.workspaceRoot)
    this.store = opts.store ?? new SessionStore(this.paths)
    this.usage = this.store.usage()
    this.now = opts.now ?? Date.now
    this.idleMs = opts.idleMs ?? IDLE_CLOSE_MS
    this.maxConcurrent = opts.maxConcurrent ?? MAX_CONCURRENT_TURNS
    this.syncDelayMs = opts.syncDelayMs ?? 33
  }

  async detect(): Promise<AgentDetectResult[]> {
    const id = this.opts.defaultProvider ?? 'claude-code'
    const provider = this.opts.providerFor(id)
    if (!provider.detect) return []
    return [await provider.detect()]
  }

  list(): SessionList {
    const sessions = this.store.list().map((s) => this.lives.get(s.id)?.meta ?? s)
    return { sessions, activeSessionId: this.store.activeId(), usage: { ...this.usage } }
  }

  load(id: string): SessionFile | null {
    const live = this.live(id)
    if (!live) return null
    this.store.setActive(id)
    this.pushSessions()
    return this.snapshot(live)
  }

  create(provider = this.opts.defaultProvider ?? 'claude-code'): ChatSession {
    const meta = newSessionMeta(newId(), this.now(), provider, this.opts.getPermissionMode())
    const live: Live = { meta, state: emptyTranscript(), run: null, unsub: null, idle: null, restart: false }
    this.lives.set(meta.id, live)
    this.store.save(this.snapshot(live), true)
    this.store.setActive(meta.id)
    this.pushSessions()
    return meta
  }

  rename(id: string, title: string): ChatSession {
    const live = this.must(id)
    const clean = title.replace(/\s+/g, ' ').trim().slice(0, 60)
    if (!clean) return live.meta
    live.meta = { ...live.meta, title: clean, titleSource: 'user', updatedAt: this.now() }
    this.persist(live, true)
    this.pushSessions()
    return live.meta
  }

  pin(id: string, pinned: boolean): ChatSession {
    const live = this.must(id)
    live.meta = { ...live.meta, pinned, updatedAt: this.now() }
    this.persist(live, true)
    this.pushSessions()
    return live.meta
  }

  async delete(id: string): Promise<void> {
    const live = this.live(id)
    if (live) {
      await this.closeRun(live)
      this.lives.delete(id)
    }
    this.store.trash(id)
    this.pushSessions()
  }

  restore(id: string): ChatSession | null {
    const file = this.store.restore(id)
    if (!file) return null
    this.store.setActive(id)
    this.pushSessions()
    return file.meta
  }

  search(query: string): ReturnType<SessionStore['search']> {
    return this.store.search(query)
  }

  send(req: SendMessageRequest): void {
    const live = this.must(req.sessionId)
    const text = req.text.replace(/\r\n/g, '\n')
    if (!text.trim()) return
    const busy = live.state.status === 'running' || live.state.status === 'awaiting-approval'
    const queue = busy || (!busy && this.runningCount() >= this.maxConcurrent)
    const message: ChatMessage = {
      id: newId(),
      role: 'user',
      createdAt: this.now(),
      blocks: [{ type: 'text', text }],
      chips: req.chips,
      contextText: req.contextText || undefined,
      attachments: req.attachments,
      queued: queue || undefined
    }
    live.state = appendUser(live.state, message)
    if (live.meta.titleSource === 'auto' && (live.meta.title === 'New chat' || live.meta.title === '')) {
      live.meta = { ...live.meta, title: autoTitle(text) }
    }
    live.meta = { ...applyMeta(live.meta, live.state, this.now()), contextChips: req.chips, contextLost: false }
    this.clearIdle(live)
    this.persist(live, true)
    this.touch(live, true)
    this.pushSessions()
    if (!queue) this.dispatch(live, compose(text, req.contextText, req.attachments))
  }

  async interrupt(id: string): Promise<void> {
    const live = this.must(id)
    await live.run?.interrupt()
  }

  respondPermission(id: string, requestId: string, decision: PermissionDecision): void {
    const live = this.must(id)
    live.state = resolvePermission(live.state, requestId, decision.allow, decision.message)
    live.meta = applyMeta(live.meta, live.state, this.now())
    live.run?.respondPermission(requestId, decision)
    this.persist(live, true)
    this.touch(live, true)
    this.pushSessions()
  }

  setOptions(id: string, patch: SessionOptionsPatch): ChatSession {
    const live = this.must(id)
    live.meta = {
      ...live.meta,
      model: patch.model === undefined ? live.meta.model : patch.model,
      effort: patch.effort === undefined ? live.meta.effort : patch.effort,
      permissionMode: patch.permissionMode ?? live.meta.permissionMode,
      updatedAt: this.now()
    }
    live.restart = true
    if (live.state.status !== 'running' && live.state.status !== 'awaiting-approval') void this.closeRun(live)
    this.persist(live, true)
    this.pushSessions()
    return live.meta
  }

  /** Re-open the agent process without sending. A quit mid-turn stays interrupted until the user asks. */
  resume(id: string): void {
    const live = this.must(id)
    if (live.meta.contextLost) return
    const run = this.ensureRun(live)
    if (!run) return
    live.state = { ...live.state, status: 'idle' }
    live.meta = applyMeta(live.meta, live.state, this.now())
    this.persist(live, true)
    this.touch(live, true)
    this.pushSessions()
  }

  continueWithSummary(id: string): void {
    const live = this.must(id)
    const text = summaryOf(live.state.messages)
    live.meta = { ...live.meta, agentSessionId: null, contextLost: false }
    live.state = { ...live.state, agentSessionId: null }
    void this.closeRun(live)
    this.send({ sessionId: id, text, chips: { ...live.meta.contextChips }, contextText: '', attachments: [] })
  }

  startFresh(id: string): void {
    const live = this.must(id)
    live.meta = { ...live.meta, agentSessionId: null, contextLost: false, status: 'idle' }
    live.state = { ...live.state, agentSessionId: null, status: 'idle' }
    void this.closeRun(live)
    this.persist(live, true)
    this.touch(live, true)
    this.pushSessions()
  }

  cancelQueued(id: string, messageId: string): void {
    const live = this.must(id)
    live.state = removeQueued(live.state, messageId)
    live.meta = applyMeta(live.meta, live.state, this.now())
    this.persist(live, true)
    this.touch(live, true)
  }

  noteChartRun(id: string, note: { ok: boolean; text: string; scriptPath?: string }): void {
    const live = this.live(id)
    if (!live) return
    live.state = {
      ...live.state,
      messages: [
        ...live.state.messages,
        {
          id: newId(),
          role: 'notice',
          createdAt: this.now(),
          kind: note.ok ? 'chart-updated' : 'chart-error',
          text: note.text,
          scriptPath: note.scriptPath
        }
      ]
    }
    live.meta = applyMeta(live.meta, live.state, this.now())
    this.persist(live, true)
    this.touch(live, true)
  }

  savePng(sessionId: string, bytes: Buffer): string {
    this.must(sessionId)
    return this.store.saveAttachment(sessionId, bytes, `${newId()}.png`)
  }

  async openExternal(url: string): Promise<void> {
    if (!this.opts.openExternal) throw new Error('opening links is not available')
    await this.opts.openExternal(url)
  }

  /** Live provider processes. Tests use this to prove quit and delete leave none behind. */
  openRunCount(): number {
    let n = 0
    for (const live of this.lives.values()) if (live.run) n++
    return n
  }

  async shutdown(): Promise<void> {
    for (const live of [...this.lives.values()]) {
      const pending: string[] = []
      for (const message of live.state.messages) {
        if (message.role !== 'assistant') continue
        for (const block of message.blocks) {
          if (block.type === 'permission' && block.state === 'pending') pending.push(block.requestId)
        }
      }
      for (const requestId of pending) {
        live.run?.respondPermission(requestId, { allow: false, message: 'App quit' })
        live.state = resolvePermission(live.state, requestId, false, 'App quit')
      }
      live.meta = applyMeta(live.meta, live.state, this.now())
      this.persist(live, true)
      await this.closeRun(live)
    }
    this.store.flushAll()
    this.store.setUsage(this.usage)
  }

  private dispatch(live: Live, prompt: string): void {
    const run = this.ensureRun(live)
    if (!run) return
    run.send({ text: prompt })
  }

  private ensureRun(live: Live): AgentRun | null {
    if (live.restart && live.run) {
      void this.closeRun(live)
      live.restart = false
    }
    if (live.run) return live.run
    if (live.meta.agentSessionId && !this.claim(live.meta.agentSessionId)) {
      this.markLost(live, 'That agent session is already open in another process.')
      return null
    }
    const provider = this.opts.providerFor(live.meta.provider)
    const run = provider.start({
      sessionId: live.meta.id,
      cwd: this.opts.workspaceRoot,
      resumeId: live.meta.agentSessionId ?? undefined,
      model: live.meta.model ?? undefined,
      effort: live.meta.effort ?? undefined,
      permission: { mode: live.meta.permissionMode, allowedTools: this.opts.getAllowedTools() }
    })
    live.run = run
    live.restart = false
    live.unsub = run.onEvent((event) => this.onEvent(live.meta.id, event))
    return run
  }

  private onEvent(id: string, event: AgentEvent): void {
    const live = this.lives.get(id)
    if (!live) return
    let next = event
    if (event.type === 'permission_request') {
      const outside = this.outsideWorkspace(event.tool, event.input)
      next = outside ? { ...event, outsideWorkspace: true } : event
      if (this.autoAllow(live, next)) {
        live.run?.respondPermission(event.requestId, { allow: true })
        return
      }
    }
    if (event.type === 'error' && isContextLostMessage(event.message)) this.markLost(live, 'Agent context was lost')
    else live.state = reduceEvent(live.state, next, this.now())
    if (event.type === 'rate_limit') {
      this.usage = { ...this.usage, status: event.status, resetsAt: event.resetsAt, utilization: event.utilization }
      this.store.setUsage(this.usage)
    }
    if (event.type === 'error') {
      this.usage = { ...this.usage, errorKind: event.kind, errorMessage: event.message, resetsAt: event.resetsAt ?? this.usage.resetsAt }
      this.store.setUsage(this.usage)
    }
    if (event.type === 'session' && event.agentSessionId) this.claim(event.agentSessionId)
    live.meta = applyMeta(live.meta, live.state, this.now())
    const immediate = event.type !== 'text_delta' && event.type !== 'thinking_delta'
    this.persist(live, immediate)
    this.touch(live, immediate)
    if (event.type === 'turn_done' || event.type === 'error' || event.type === 'interrupted') {
      this.armIdle(live)
      this.pumpAll()
      this.pushSessions()
    }
  }

  private autoAllow(live: Live, event: Extract<AgentEvent, { type: 'permission_request' }>): boolean {
    if (live.meta.permissionMode !== 'auto-edit') return false
    if (!isEditTool(event.tool)) return false
    if (event.outsideWorkspace) return false
    return this.inside(toolPath(event.input))
  }

  private outsideWorkspace(tool: string, input: unknown): boolean {
    if (!isEditTool(tool) && tool !== 'Read') return false
    const path = toolPath(input)
    if (!path) return false
    return !this.inside(path)
  }

  private inside(path: string | null): boolean {
    if (!path) return false
    return (
      resolveInsideWorkspace(this.opts.workspaceRoot, path, {
        exists: existsSync,
        realpath: (p) => realpathSync(p)
      }) != null
    )
  }

  private markLost(live: Live, text: string): void {
    live.meta = { ...live.meta, contextLost: true }
    live.state = {
      ...live.state,
      status: 'error',
      messages: [
        ...live.state.messages,
        { id: newId(), role: 'notice', createdAt: this.now(), kind: 'context-lost', text }
      ]
    }
    live.meta = applyMeta(live.meta, live.state, this.now())
  }

  private pumpAll(): void {
    for (const live of this.lives.values()) this.pump(live)
  }

  private pump(live: Live): void {
    if (live.state.status === 'running' || live.state.status === 'awaiting-approval') return
    const queued = live.state.messages.find((m): m is ChatMessage => m.role === 'user' && Boolean(m.queued))
    if (!queued) return
    if (this.runningCount() >= this.maxConcurrent) return
    const text = queued.blocks.filter((b) => b.type === 'text').map((b) => (b.type === 'text' ? b.text : '')).join('\n')
    live.state = {
      ...live.state,
      status: 'running',
      messages: live.state.messages.map((m) => (m.id === queued.id ? { ...queued, queued: undefined } : m))
    }
    live.meta = applyMeta(live.meta, live.state, this.now())
    this.persist(live, true)
    this.touch(live, true)
    this.dispatch(live, compose(text, queued.contextText ?? '', queued.attachments ?? []))
  }

  private runningCount(): number {
    let n = 0
    for (const live of this.lives.values()) {
      if (live.state.status === 'running' || live.state.status === 'awaiting-approval') n++
    }
    return n
  }

  private armIdle(live: Live): void {
    this.clearIdle(live)
    live.idle = setTimeout(() => {
      live.idle = null
      void this.closeRun(live)
    }, this.idleMs)
  }

  private clearIdle(live: Live): void {
    if (live.idle) clearTimeout(live.idle)
    live.idle = null
  }

  private async closeRun(live: Live): Promise<void> {
    this.clearIdle(live)
    live.unsub?.()
    live.unsub = null
    const run = live.run
    live.run = null
    if (live.meta.agentSessionId) this.release(live.meta.agentSessionId)
    await run?.close()
  }

  private claim(agentSessionId: string): boolean {
    const file = this.lockFile(agentSessionId)
    mkdirSync(join(file, '..'), { recursive: true })
    if (existsSync(file)) {
      const pid = Number(readFileSync(file, 'utf8'))
      if (pid && pid !== process.pid && alive(pid)) return false
    }
    writeFileSync(file, String(process.pid))
    return true
  }

  private release(agentSessionId: string): void {
    const file = this.lockFile(agentSessionId)
    try {
      if (existsSync(file) && readFileSync(file, 'utf8').trim() === String(process.pid)) unlinkSync(file)
    } catch {
      // already released
    }
  }

  private lockFile(agentSessionId: string): string {
    const safe = agentSessionId.replace(/[^A-Za-z0-9._-]/g, '')
    return join(this.paths.root, 'locks', safe || 'session')
  }

  private live(id: string): Live | null {
    const cached = this.lives.get(id)
    if (cached) return cached
    const file = this.store.read(id)
    if (!file) return null
    const live: Live = {
      meta: file.meta,
      state: transcriptFrom(file.messages, file.meta.status, file.meta.agentSessionId, file.meta.model),
      run: null,
      unsub: null,
      idle: null,
      restart: false
    }
    this.lives.set(id, live)
    return live
  }

  private must(id: string): Live {
    const live = this.live(id)
    if (!live) throw new Error(`unknown session ${id}`)
    return live
  }

  private snapshot(live: Live): SessionFile {
    return { schemaVersion: AGENT_SCHEMA_VERSION, meta: live.meta, messages: live.state.messages }
  }

  private persist(live: Live, immediate: boolean): void {
    this.store.save(this.snapshot(live), immediate)
  }

  private touch(live: Live, immediate: boolean): void {
    this.pendingSync.add(live.meta.id)
    if (immediate || this.syncDelayMs === 0) {
      this.flushSync()
      return
    }
    if (this.syncTimer) return
    this.syncTimer = setTimeout(() => this.flushSync(), this.syncDelayMs)
  }

  private flushSync(): void {
    if (this.syncTimer) clearTimeout(this.syncTimer)
    this.syncTimer = null
    for (const id of this.pendingSync) {
      const live = this.lives.get(id)
      if (!live) continue
      this.opts.onSync?.({ sessionId: id, meta: live.meta, messages: live.state.messages, usage: { ...this.usage } })
    }
    this.pendingSync.clear()
  }

  private pushSessions(): void {
    this.opts.onSessions?.(this.list())
  }
}

function compose(text: string, context: string, attachments: ChatAttachment[]): string {
  let out = text
  if (context.trim()) out += `\n\n${context.trim()}`
  if (attachments.length) out += `\n\nAttached files:\n${attachments.map((a) => a.path).join('\n')}`
  return out
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
