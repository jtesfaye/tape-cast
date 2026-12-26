// Chat / agent contracts shared by main, preload and the renderer.
// The renderer never sees raw provider lines; main normalizes them into AgentEvent.

export const AGENT_SCHEMA_VERSION = 1
/** User text + appended context, enforced on every send. */
export const MAX_MESSAGE_CHARS = 200_000
/** Tool output stored above this is truncated; the original length is kept. */
export const TOOL_OUTPUT_LIMIT = 20_000
export const MAX_CONCURRENT_TURNS = 3
export const IDLE_CLOSE_MS = 10 * 60 * 1000
export const TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000
export const UNDO_DELETE_MS = 8_000
export const TITLE_MAX = 60
export const PREVIEW_MAX = 120
export const SUMMARY_MESSAGES = 20

export type PermissionMode = 'ask' | 'auto-edit'
export type SessionStatus = 'idle' | 'running' | 'awaiting-approval' | 'interrupted' | 'error'
export type AppViewId = 'chat' | 'chart' | 'backtest' | 'trade-embed'
/** Reserved so a later Strategy Lab view does not reshape the shell. Not built in v1. */
export type ViewId = AppViewId | 'strategy-lab'
export const APP_VIEWS: readonly AppViewId[] = ['chat', 'chart', 'backtest', 'trade-embed']
export type AfterEditBehavior = 'stay' | 'badge' | 'switch'
export type TitleSource = 'auto' | 'user'

export interface ChipState {
  chart: boolean
  script: boolean
  lastRun: boolean
  lastError: boolean
  screenshot: boolean
}

export const EMPTY_CHIPS: ChipState = {
  chart: false,
  script: false,
  lastRun: false,
  lastError: false,
  screenshot: false
}

/** Reads, edits, and the shell prefixes the orchestrator already allows. Never a skip-permissions flag. */
export const DEFAULT_ALLOWED_TOOLS: readonly string[] = [
  'Read',
  'Edit',
  'Write',
  'MultiEdit',
  'Glob',
  'Grep',
  'LS',
  'Bash(npm:*)',
  'Bash(npx:*)',
  'Bash(node:*)',
  'Bash(python:*)',
  'Bash(python3:*)',
  'Bash(.venv/bin/python:*)',
  'Bash(.venv/bin/pip:*)',
  'Bash(.venv\\Scripts\\python.exe:*)',
  'Bash(pip:*)',
  'Bash(git:*)',
  'Bash(ls:*)',
  'Bash(mkdir:*)',
  'Bash(cat:*)'
]

export const CLAUDE_MODELS: readonly string[] = ['sonnet', 'opus', 'haiku']
export const CLAUDE_EFFORTS: readonly string[] = ['low', 'medium', 'high', 'max']

export interface ChatSession {
  id: string
  title: string
  titleSource: TitleSource
  createdAt: number
  updatedAt: number
  pinned: boolean
  provider: string
  agentSessionId: string | null
  model: string | null
  effort: string | null
  permissionMode: PermissionMode
  status: SessionStatus
  contextChips: ChipState
  preview: string
  /** Set when --resume failed and the user has not chosen Continue or Start fresh. */
  contextLost?: boolean
}

export interface ChatAttachment {
  path: string
  name: string
}

export type ChatBlock =
  | { type: 'text'; text: string }
  | { type: 'thinking'; text: string; startedAt?: number; durationMs?: number }
  | {
      type: 'tool'
      id: string
      name: string
      input: unknown
      output?: string
      outputTruncated?: boolean
      outputOriginalLength?: number
      ok?: boolean
    }
  | {
      type: 'permission'
      requestId: string
      toolUseId: string
      tool: string
      input: unknown
      suggestions?: unknown[]
      description?: string
      outsideWorkspace?: boolean
      state: 'pending' | 'allowed' | 'denied'
      message?: string
    }

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  createdAt: number
  blocks: ChatBlock[]
  chips?: ChipState
  /** Exact `<workshop-context>` block appended to this send, if any. */
  contextText?: string
  attachments?: ChatAttachment[]
  queued?: boolean
  durationMs?: number
  costUsd?: number
  stopReason?: string
}

export interface NoticeMessage {
  id: string
  role: 'notice'
  createdAt: number
  kind: 'chart-updated' | 'chart-error' | 'context-lost' | 'info' | 'interrupted' | 'usage-limit' | 'auth' | 'error'
  text: string
  scriptPath?: string
}

export type TranscriptItem = ChatMessage | NoticeMessage

export interface UsageSnapshot {
  status: string
  /** Five-hour utilization, 0..1. */
  utilization?: number
  /** Epoch seconds. */
  resetsAt?: number
  errorKind?: 'usage_limit' | 'auth' | 'cli_missing' | 'network' | 'protocol' | 'crash'
  errorMessage?: string
}

export const EMPTY_USAGE: UsageSnapshot = { status: 'unknown' }

export interface SessionFile {
  schemaVersion: number
  meta: ChatSession
  messages: TranscriptItem[]
}

export interface SessionList {
  sessions: ChatSession[]
  activeSessionId: string | null
  usage: UsageSnapshot
}

export interface SearchHit {
  sessionId: string
  title: string
  /** Short snippet with the matched text. */
  match: string
  field: 'title' | 'message'
  messageId?: string
}

export interface AgentCapabilities {
  resume: boolean
  interrupt: boolean
  permissions: boolean
  modelPicker: boolean
  effortPicker: boolean
  images: boolean
  models?: string[]
  efforts?: string[]
}

export interface AgentDetectResult {
  id: string
  label: string
  available: boolean
  version?: string
  loggedIn?: boolean
  detail?: string
  capabilities: AgentCapabilities
}

export type AgentErrorKind = 'usage_limit' | 'auth' | 'cli_missing' | 'network' | 'protocol' | 'crash'

export type AgentEvent =
  | { type: 'session'; agentSessionId: string; model: string }
  | { type: 'text_delta'; messageId: string; text: string }
  | { type: 'thinking_delta'; messageId: string; text: string }
  | { type: 'message_done'; messageId: string }
  | { type: 'tool_use'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; id: string; ok: boolean; output: string }
  | {
      type: 'permission_request'
      requestId: string
      toolUseId: string
      tool: string
      input: unknown
      suggestions?: unknown[]
      description?: string
      outsideWorkspace?: boolean
    }
  | { type: 'turn_done'; durationMs: number; costUsd?: number; stopReason: string }
  | { type: 'rate_limit'; status: string; resetsAt?: number; utilization?: number }
  | { type: 'error'; kind: AgentErrorKind; message: string; resetsAt?: number }
  | { type: 'interrupted' }

export interface AgentRunOptions {
  sessionId: string
  cwd: string
  resumeId?: string
  model?: string
  effort?: string
  permission: { mode: PermissionMode; allowedTools: string[] }
}

export interface PermissionDecision {
  allow: boolean
  remember?: boolean
  message?: string
}

export interface SendTurn {
  text: string
  attachments?: { path: string }[]
}

export interface SendMessageRequest {
  sessionId: string
  text: string
  chips: ChipState
  /** Exact text the chip popovers showed; main appends it, it does not rebuild it. */
  contextText: string
  attachments: ChatAttachment[]
}

export interface SessionOptionsPatch {
  model?: string | null
  effort?: string | null
  permissionMode?: PermissionMode
}

/** Pushed to the renderer at most every 33 ms while tokens stream, and immediately on turn boundaries. */
export interface AgentSync {
  sessionId: string
  meta: ChatSession
  messages: TranscriptItem[]
  usage: UsageSnapshot
}

export function newSessionMeta(id: string, now: number, provider: string, permissionMode: PermissionMode): ChatSession {
  return {
    id,
    title: 'New chat',
    titleSource: 'auto',
    createdAt: now,
    updatedAt: now,
    pinned: false,
    provider,
    agentSessionId: null,
    model: null,
    effort: null,
    permissionMode,
    status: 'idle',
    contextChips: { ...EMPTY_CHIPS },
    preview: ''
  }
}

export function isViewId(v: unknown): v is AppViewId {
  return v === 'chat' || v === 'chart' || v === 'backtest' || v === 'trade-embed'
}

export function isPermissionMode(v: unknown): v is PermissionMode {
  return v === 'ask' || v === 'auto-edit'
}

export function isAfterEdit(v: unknown): v is AfterEditBehavior {
  return v === 'stay' || v === 'badge' || v === 'switch'
}
