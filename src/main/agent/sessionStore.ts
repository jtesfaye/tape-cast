import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  AGENT_SCHEMA_VERSION,
  EMPTY_USAGE,
  TRASH_RETENTION_MS,
  type ChatSession,
  type SearchHit,
  type SessionFile,
  type TranscriptItem,
  type UsageSnapshot
} from '../../shared/agent'

interface IndexFile {
  schemaVersion: number
  activeSessionId: string | null
  sessions: ChatSession[]
  usage: UsageSnapshot
}

export interface StorePaths {
  root: string
  sessions: string
  trash: string
  attachments: string
  logs: string
  index: string
}

export function workshopPaths(workspaceRoot: string): StorePaths {
  const root = process.env.WORKSHOP_DIR || join(workspaceRoot, '.workshop')
  const sessions = join(root, 'sessions')
  return {
    root,
    sessions,
    trash: join(root, 'trash'),
    attachments: join(root, 'attachments'),
    logs: join(root, 'logs'),
    index: join(sessions, 'index.json')
  }
}

let tmpSeq = 0

function atomicWrite(file: string, text: string): void {
  mkdirSync(join(file, '..'), { recursive: true })
  const base = file.split(/[\\/]/).pop() ?? 'file'
  const tmp = join(join(file, '..'), `.${base}.${process.pid}.${++tmpSeq}.tmp`)
  writeFileSync(tmp, text)
  renameSync(tmp, file)
}

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, 'utf8')) as unknown
}

function isSession(v: unknown): v is ChatSession {
  if (!v || typeof v !== 'object') return false
  const s = v as ChatSession
  return typeof s.id === 'string' && typeof s.title === 'string' && typeof s.createdAt === 'number'
}

function parseFile(raw: unknown): SessionFile | null {
  if (!raw || typeof raw !== 'object') return null
  const row = raw as SessionFile
  if (row.schemaVersion != null && row.schemaVersion !== AGENT_SCHEMA_VERSION) return null
  if (!isSession(row.meta) || !Array.isArray(row.messages)) return null
  return { schemaVersion: AGENT_SCHEMA_VERSION, meta: row.meta, messages: row.messages as TranscriptItem[] }
}

/**
 * `.workshop/` session index, transcripts, trash and attachments.
 * Writes are atomic. Streaming saves are debounced to at most one per second; turn end flushes immediately.
 * A corrupt file is renamed aside and dropped. Startup never throws because of one bad session.
 */
export class SessionStore {
  private index: IndexFile = { schemaVersion: AGENT_SCHEMA_VERSION, activeSessionId: null, sessions: [], usage: { ...EMPTY_USAGE } }
  private timers = new Map<string, ReturnType<typeof setTimeout>>()
  private lastWrite = new Map<string, number>()
  private pending = new Map<string, SessionFile>()

  constructor(
    readonly paths: StorePaths,
    private now: () => number = Date.now
  ) {
    this.load()
  }

  list(): ChatSession[] {
    return this.index.sessions.map((s) => ({ ...s }))
  }

  activeId(): string | null {
    return this.index.activeSessionId
  }

  usage(): UsageSnapshot {
    return { ...this.index.usage }
  }

  setUsage(usage: UsageSnapshot): void {
    this.index.usage = usage
    this.writeIndex()
  }

  setActive(id: string | null): void {
    this.index.activeSessionId = id
    this.writeIndex()
  }

  upsertMeta(meta: ChatSession, immediate = true): void {
    const i = this.index.sessions.findIndex((s) => s.id === meta.id)
    if (i >= 0) this.index.sessions[i] = meta
    else this.index.sessions.unshift(meta)
    if (immediate) this.writeIndex()
  }

  read(id: string): SessionFile | null {
    const file = this.file(id)
    if (!existsSync(file)) return null
    try {
      const parsed = parseFile(readJson(file))
      if (!parsed) {
        this.aside(file)
        this.drop(id)
        return null
      }
      return parsed
    } catch {
      this.aside(file)
      this.drop(id)
      return null
    }
  }

  /** Debounced while tokens stream. `immediate` flushes now (turn end, rename, delete). */
  save(file: SessionFile, immediate = false): void {
    this.pending.set(file.meta.id, file)
    this.upsertMeta(file.meta, false)
    if (immediate) {
      this.flush(file.meta.id)
      return
    }
    if (this.timers.has(file.meta.id)) return
    const elapsed = this.now() - (this.lastWrite.get(file.meta.id) ?? 0)
    const wait = Math.max(0, 1000 - elapsed)
    this.timers.set(
      file.meta.id,
      setTimeout(() => this.flush(file.meta.id), wait)
    )
  }

  flush(id: string): void {
    const timer = this.timers.get(id)
    if (timer) clearTimeout(timer)
    this.timers.delete(id)
    const file = this.pending.get(id)
    if (!file) return
    this.pending.delete(id)
    atomicWrite(this.file(id), JSON.stringify({ ...file, schemaVersion: AGENT_SCHEMA_VERSION }))
    this.lastWrite.set(id, this.now())
    this.writeIndex()
  }

  flushAll(): void {
    for (const id of [...this.pending.keys()]) this.flush(id)
  }

  trash(id: string): void {
    this.flush(id)
    const src = this.file(id)
    if (existsSync(src)) {
      mkdirSync(this.paths.trash, { recursive: true })
      renameSync(src, join(this.paths.trash, `${id}.json`))
    }
    this.drop(id)
  }

  restore(id: string): SessionFile | null {
    const src = join(this.paths.trash, `${id}.json`)
    if (!existsSync(src)) return null
    mkdirSync(this.paths.sessions, { recursive: true })
    renameSync(src, this.file(id))
    const file = this.read(id)
    if (!file) return null
    this.upsertMeta(file.meta)
    return file
  }

  search(query: string): SearchHit[] {
    const q = query.trim().toLowerCase()
    if (!q) return []
    const hits: SearchHit[] = []
    for (const meta of this.index.sessions) {
      if (meta.title.toLowerCase().includes(q)) {
        hits.push({ sessionId: meta.id, title: meta.title, match: meta.title, field: 'title' })
      }
      const file = this.read(meta.id)
      if (!file) continue
      for (const message of file.messages) {
        const text = messageText(message)
        const at = text.toLowerCase().indexOf(q)
        if (at < 0) continue
        const start = Math.max(0, at - 24)
        hits.push({
          sessionId: meta.id,
          title: meta.title,
          match: text.slice(start, start + q.length + 48),
          field: 'message',
          messageId: message.id
        })
        break
      }
    }
    return hits
  }

  purgeTrash(retentionMs = TRASH_RETENTION_MS): number {
    if (!existsSync(this.paths.trash)) return 0
    let n = 0
    const cutoff = this.now() - retentionMs
    for (const name of readdirSync(this.paths.trash)) {
      const file = join(this.paths.trash, name)
      try {
        if (statSync(file).mtimeMs < cutoff) {
          unlinkSync(file)
          n++
        }
      } catch {
        // a file disappearing mid-purge is fine
      }
    }
    return n
  }

  saveAttachment(sessionId: string, bytes: Buffer, name: string): string {
    const dir = join(this.paths.attachments, sessionId)
    mkdirSync(dir, { recursive: true })
    const safe = name.replace(/[^A-Za-z0-9._-]/g, '') || 'file.bin'
    const dest = join(dir, safe)
    const tmp = `${dest}.${process.pid}.tmp`
    writeFileSync(tmp, bytes)
    renameSync(tmp, dest)
    return dest
  }

  private load(): void {
    mkdirSync(this.paths.sessions, { recursive: true })
    if (existsSync(this.paths.index)) {
      try {
        const raw = readJson(this.paths.index) as Partial<IndexFile>
        if (raw.schemaVersion != null && raw.schemaVersion !== AGENT_SCHEMA_VERSION) this.aside(this.paths.index)
        else {
          this.index = {
            schemaVersion: AGENT_SCHEMA_VERSION,
            activeSessionId: typeof raw.activeSessionId === 'string' ? raw.activeSessionId : null,
            sessions: Array.isArray(raw.sessions) ? raw.sessions.filter(isSession) : [],
            usage: raw.usage && typeof raw.usage === 'object' ? (raw.usage as UsageSnapshot) : { ...EMPTY_USAGE }
          }
        }
      } catch {
        this.aside(this.paths.index)
      }
    }
    const kept: ChatSession[] = []
    for (const meta of this.index.sessions) {
      const file = this.file(meta.id)
      if (!existsSync(file)) continue
      try {
        const parsed = parseFile(readJson(file))
        if (!parsed) {
          this.aside(file)
          continue
        }
        let next = parsed.meta
        if (next.status === 'running' || next.status === 'awaiting-approval') {
          next = { ...next, status: 'interrupted' }
          const messages = [...parsed.messages]
          messages.push({
            id: `notice-${this.now()}`,
            role: 'notice',
            createdAt: this.now(),
            kind: 'interrupted',
            text: 'This turn was still running when the app quit. Resume when you want to continue.'
          })
          atomicWrite(file, JSON.stringify({ schemaVersion: AGENT_SCHEMA_VERSION, meta: next, messages }))
        }
        kept.push(next)
      } catch {
        this.aside(file)
      }
    }
    this.index.sessions = kept
    if (this.index.activeSessionId && !kept.some((s) => s.id === this.index.activeSessionId)) this.index.activeSessionId = kept[0]?.id ?? null
    this.purgeTrash()
    this.writeIndex()
  }

  private drop(id: string): void {
    this.index.sessions = this.index.sessions.filter((s) => s.id !== id)
    if (this.index.activeSessionId === id) this.index.activeSessionId = this.index.sessions[0]?.id ?? null
    this.writeIndex()
  }

  private writeIndex(): void {
    atomicWrite(this.paths.index, JSON.stringify(this.index, null, 2))
  }

  private file(id: string): string {
    return join(this.paths.sessions, `${id}.json`)
  }

  private aside(file: string): void {
    const dest = `${file}.corrupt`
    try {
      if (existsSync(dest)) rmSync(dest, { force: true })
      renameSync(file, dest)
    } catch {
      // already gone
    }
  }
}

function messageText(message: TranscriptItem): string {
  if (message.role === 'notice') return message.text
  return message.blocks
    .map((b) => (b.type === 'text' || b.type === 'thinking' ? b.text : ''))
    .join(' ')
}

export function newId(): string {
  return randomUUID()
}
