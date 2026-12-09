import {
  PREVIEW_MAX,
  SUMMARY_MESSAGES,
  TITLE_MAX,
  TOOL_OUTPUT_LIMIT,
  type AgentEvent,
  type ChatBlock,
  type ChatMessage,
  type ChatSession,
  type NoticeMessage,
  type SessionStatus,
  type TranscriptItem
} from './agent'

export interface TranscriptState {
  messages: TranscriptItem[]
  status: SessionStatus
  agentSessionId: string | null
  model: string | null
  preview: string
}

export function emptyTranscript(): TranscriptState {
  return { messages: [], status: 'idle', agentSessionId: null, model: null, preview: '' }
}

export function transcriptFrom(messages: TranscriptItem[], status: SessionStatus, agentSessionId: string | null, model: string | null): TranscriptState {
  return { messages, status, agentSessionId, model, preview: previewOf(messages) }
}

function isChat(m: TranscriptItem): m is ChatMessage {
  return m.role === 'user' || m.role === 'assistant'
}

function clone(state: TranscriptState): TranscriptState {
  return { ...state, messages: state.messages }
}

function truncateOutput(output: string): { output: string; outputTruncated?: boolean; outputOriginalLength?: number } {
  if (output.length <= TOOL_OUTPUT_LIMIT) return { output }
  return {
    output: `${output.slice(0, TOOL_OUTPUT_LIMIT)}\n… truncated (${output.length.toLocaleString()} chars)`,
    outputTruncated: true,
    outputOriginalLength: output.length
  }
}

export function previewOf(messages: TranscriptItem[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (!isChat(m) || m.queued) continue
    if (m.role === 'user') {
      const text = m.blocks.filter((b): b is Extract<ChatBlock, { type: 'text' }> => b.type === 'text').map((b) => b.text).join(' ')
      const one = text.replace(/\s+/g, ' ').trim()
      if (one) return one.slice(0, PREVIEW_MAX)
    } else {
      const text = m.blocks.filter((b): b is Extract<ChatBlock, { type: 'text' }> => b.type === 'text').map((b) => b.text).join(' ')
      const one = text.replace(/\s+/g, ' ').trim()
      if (one) return one.slice(0, PREVIEW_MAX)
    }
  }
  return ''
}

export function autoTitle(text: string): string {
  const one = text.replace(/\s+/g, ' ').trim()
  if (!one) return 'New chat'
  return one.length <= TITLE_MAX ? one : `${one.slice(0, TITLE_MAX - 1)}…`
}

function ensureAssistant(messages: TranscriptItem[], messageId: string, now: number): { messages: TranscriptItem[]; message: ChatMessage } {
  const idx = messages.findIndex((m) => m.id === messageId && m.role === 'assistant')
  if (idx >= 0) return { messages, message: messages[idx] as ChatMessage }
  const message: ChatMessage = { id: messageId, role: 'assistant', createdAt: now, blocks: [] }
  return { messages: [...messages, message], message }
}

function replaceMessage(messages: TranscriptItem[], message: ChatMessage): TranscriptItem[] {
  const idx = messages.findIndex((m) => m.id === message.id)
  if (idx < 0) return [...messages, message]
  const next = messages.slice()
  next[idx] = message
  return next
}

function appendBlockText(message: ChatMessage, kind: 'text' | 'thinking', text: string, now: number): ChatMessage {
  const blocks = message.blocks.slice()
  const last = blocks[blocks.length - 1]
  if (last && last.type === kind) {
    blocks[blocks.length - 1] = { ...last, text: last.text + text }
    return { ...message, blocks }
  }
  if (kind === 'thinking') blocks.push({ type: 'thinking', text, startedAt: now })
  else blocks.push({ type: 'text', text })
  return { ...message, blocks }
}

function patchTool(messages: TranscriptItem[], id: string, patch: (tool: Extract<ChatBlock, { type: 'tool' }>) => Extract<ChatBlock, { type: 'tool' }>): TranscriptItem[] {
  return messages.map((m) => {
    if (m.role !== 'assistant') return m
    let changed = false
    const blocks = m.blocks.map((b) => {
      if (b.type === 'tool' && b.id === id) {
        changed = true
        return patch(b)
      }
      return b
    })
    return changed ? { ...m, blocks } : m
  })
}

export function reduceEvent(state: TranscriptState, event: AgentEvent, now: number): TranscriptState {
  const next = clone(state)
  const touch = (messages: TranscriptItem[], status: SessionStatus = next.status): TranscriptState => {
    next.messages = messages
    next.status = status
    next.preview = previewOf(messages)
    return next
  }

  switch (event.type) {
    case 'session': {
      if (event.agentSessionId) next.agentSessionId = event.agentSessionId
      if (event.model) next.model = event.model
      return next
    }
    case 'text_delta':
    case 'thinking_delta': {
      const ensured = ensureAssistant(next.messages, event.messageId, now)
      const kind = event.type === 'text_delta' ? 'text' : 'thinking'
      const message = appendBlockText(ensured.message, kind, event.text, now)
      const status: SessionStatus = next.status === 'awaiting-approval' ? 'awaiting-approval' : 'running'
      return touch(replaceMessage(ensured.messages, message), status)
    }
    case 'message_done': {
      const idx = next.messages.findIndex((m) => m.id === event.messageId && m.role === 'assistant')
      if (idx < 0) return next
      const message = next.messages[idx] as ChatMessage
      const blocks = message.blocks.map((b) => {
        if (b.type !== 'thinking' || b.durationMs != null || b.startedAt == null) return b
        return { ...b, durationMs: Math.max(0, now - b.startedAt) }
      })
      return touch(replaceMessage(next.messages, { ...message, blocks }))
    }
    case 'tool_use': {
      const id = event.id || `tool-${now}`
      let host = next.messages.find((m) => m.role === 'assistant' && m.blocks.some((b) => b.type === 'tool' && b.id === id))
      const messages = host ? next.messages : ensureAssistant(next.messages, `asst-${id}`, now).messages
      if (!host) host = messages[messages.length - 1]
      if (!host || host.role !== 'assistant') return next
      if (host.blocks.some((b) => b.type === 'tool' && b.id === id)) return next
      const message: ChatMessage = {
        ...host,
        blocks: [...host.blocks, { type: 'tool', id, name: event.name, input: event.input }]
      }
      const status: SessionStatus = next.status === 'awaiting-approval' ? 'awaiting-approval' : 'running'
      return touch(replaceMessage(messages, message), status)
    }
    case 'tool_result': {
      const clipped = truncateOutput(event.output)
      return touch(
        patchTool(next.messages, event.id, (tool) => ({ ...tool, ...clipped, ok: event.ok })),
        next.status === 'awaiting-approval' ? 'awaiting-approval' : 'running'
      )
    }
    case 'permission_request': {
      const ensured = ensureAssistant(next.messages, `perm-${event.requestId}`, now)
      const message = ensured.message
      if (message.blocks.some((b) => b.type === 'permission' && b.requestId === event.requestId)) return touch(next.messages, 'awaiting-approval')
      const updated: ChatMessage = {
        ...message,
        blocks: [
          ...message.blocks,
          {
            type: 'permission',
            requestId: event.requestId,
            toolUseId: event.toolUseId,
            tool: event.tool,
            input: event.input,
            suggestions: event.suggestions,
            description: event.description,
            outsideWorkspace: event.outsideWorkspace,
            state: 'pending'
          }
        ]
      }
      return touch(replaceMessage(ensured.messages, updated), 'awaiting-approval')
    }
    case 'turn_done': {
      const messages = next.messages.map((m, i) => {
        if (i !== next.messages.length - 1 || m.role !== 'assistant') return m
        return { ...m, durationMs: event.durationMs, costUsd: event.costUsd, stopReason: event.stopReason }
      })
      return touch(messages, 'idle')
    }
    case 'rate_limit':
      return next
    case 'error': {
      const kind = event.kind === 'usage_limit' ? 'usage-limit' : event.kind === 'auth' ? 'auth' : 'error'
      const notice: NoticeMessage = {
        id: `notice-${now}`,
        role: 'notice',
        createdAt: now,
        kind,
        text: event.message
      }
      return touch([...next.messages, notice], 'error')
    }
    case 'interrupted': {
      const notice: NoticeMessage = {
        id: `notice-${now}`,
        role: 'notice',
        createdAt: now,
        kind: 'interrupted',
        text: 'Turn interrupted.'
      }
      return touch([...next.messages, notice], 'interrupted')
    }
    default:
      return next
  }
}

export function resolvePermission(state: TranscriptState, requestId: string, allow: boolean, message?: string): TranscriptState {
  const next = clone(state)
  next.messages = next.messages.map((m) => {
    if (m.role !== 'assistant') return m
    const blocks = m.blocks.map((b) => {
      if (b.type === 'permission' && b.requestId === requestId && b.state === 'pending') {
        return { ...b, state: allow ? ('allowed' as const) : ('denied' as const), message }
      }
      return b
    })
    return { ...m, blocks }
  })
  const stillPending = next.messages.some((m) => m.role === 'assistant' && m.blocks.some((b) => b.type === 'permission' && b.state === 'pending'))
  next.status = stillPending ? 'awaiting-approval' : 'running'
  return next
}

export function appendUser(state: TranscriptState, message: ChatMessage): TranscriptState {
  const messages = [...state.messages, message]
  return { ...state, messages, status: message.queued ? state.status : 'running', preview: message.queued ? state.preview : previewOf(messages) }
}

export function removeQueued(state: TranscriptState, messageId: string): TranscriptState {
  const messages = state.messages.filter((m) => !(m.role === 'user' && m.id === messageId && m.queued))
  return { ...state, messages, preview: previewOf(messages) }
}

export function markInterrupted(state: TranscriptState, now: number): TranscriptState {
  if (state.status !== 'running' && state.status !== 'awaiting-approval') return state
  return reduceEvent({ ...state, status: 'interrupted' }, { type: 'interrupted' }, now)
}

/** Quoted context seeded into a fresh agent session after --resume fails. */
export function summaryOf(messages: TranscriptItem[], limit = SUMMARY_MESSAGES): string {
  const chats = messages.filter(isChat).filter((m) => !m.queued).slice(-limit)
  const lines = chats.map((m) => {
    const text = m.blocks
      .filter((b): b is Extract<ChatBlock, { type: 'text' }> => b.type === 'text')
      .map((b) => b.text)
      .join('\n')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 500)
    return `> ${m.role}: ${text || '(no text)'}`
  })
  return [
    'The previous agent session was lost. Continue from this summary of the conversation so far:',
    '',
    ...lines
  ].join('\n')
}

export function applyMeta(meta: ChatSession, state: TranscriptState, now: number): ChatSession {
  return {
    ...meta,
    updatedAt: now,
    status: state.status,
    preview: state.preview,
    agentSessionId: state.agentSessionId ?? meta.agentSessionId,
    model: state.model ?? meta.model
  }
}
