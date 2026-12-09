import type { AgentEvent } from '../../shared/agent'
import { normalizeUtilization } from '../../shared/usage'

interface BlockState {
  type: string
  id?: string
  name?: string
  json: string
}

/**
 * Maps one CLI stdout object onto zero or more AgentEvents.
 * Unknown event types are ignored so a CLI update cannot crash the app.
 * Partial `stream_event` deltas drive text; the final `assistant` message fills any gap.
 */
export class ClaudeNormalizer {
  private messageId = ''
  private streamedText = ''
  private streamedThinking = ''
  private blocks = new Map<number, BlockState>()
  private announcedTools = new Set<string>()
  private messageClosed = false

  push(raw: unknown): AgentEvent[] {
    if (!raw || typeof raw !== 'object') return []
    const row = raw as Record<string, unknown>
    if (row.type === 'invalid') return []
    switch (row.type) {
      case 'system':
        return this.system(row)
      case 'rate_limit_event':
        return this.rateLimit(row)
      case 'stream_event':
        return this.stream(row.event)
      case 'assistant':
        return this.assistant(row)
      case 'user':
        return this.user(row)
      case 'result':
        return this.result(row)
      case 'control_request':
        return this.control(row)
      default:
        return []
    }
  }

  private system(row: Record<string, unknown>): AgentEvent[] {
    if (row.subtype !== 'init') return []
    const id = stringOf(row.session_id)
    if (!id) return []
    return [{ type: 'session', agentSessionId: id, model: stringOf(row.model) }]
  }

  private rateLimit(row: Record<string, unknown>): AgentEvent[] {
    const info = recordOf(row.rate_limit_info) ?? row
    const windows = recordOf(info.unifiedWindows)
    const five = recordOf(windows?.five_hour)
    const status = stringOf(info.status) || stringOf(five?.status) || 'unknown'
    const resetsAt = numberOf(five?.resetsAt) ?? numberOf(info.resetsAt)
    const utilization = normalizeUtilization(numberOf(five?.utilization) ?? numberOf(info.utilization))
    const event: AgentEvent = { type: 'rate_limit', status, resetsAt, utilization }
    if (status && status !== 'allowed' && status !== 'unknown') {
      return [event, { type: 'error', kind: 'usage_limit', message: 'Claude usage limit reached.', resetsAt }]
    }
    return [event]
  }

  private stream(event: unknown): AgentEvent[] {
    const ev = recordOf(event)
    if (!ev) return []
    if (ev.type === 'message_start') {
      const message = recordOf(ev.message)
      this.messageId = stringOf(message?.id) || this.messageId || `msg-${Date.now()}`
      this.streamedText = ''
      this.streamedThinking = ''
      this.blocks.clear()
      this.messageClosed = false
      return []
    }
    if (ev.type === 'content_block_start') {
      const block = recordOf(ev.content_block)
      const index = numberOf(ev.index) ?? this.blocks.size
      this.blocks.set(index, {
        type: stringOf(block?.type),
        id: stringOf(block?.id),
        name: stringOf(block?.name),
        json: ''
      })
      return []
    }
    if (ev.type === 'content_block_delta') {
      const delta = recordOf(ev.delta)
      if (!delta) return []
      const id = this.messageId || 'msg'
      if (delta.type === 'text_delta') {
        const text = stringOf(delta.text)
        this.streamedText += text
        return text ? [{ type: 'text_delta', messageId: id, text }] : []
      }
      if (delta.type === 'thinking_delta') {
        const text = stringOf(delta.thinking) || stringOf(delta.text)
        this.streamedThinking += text
        return text ? [{ type: 'thinking_delta', messageId: id, text }] : []
      }
      if (delta.type === 'input_json_delta') {
        const index = numberOf(ev.index)
        const block = index == null ? undefined : this.blocks.get(index)
        if (block) block.json += stringOf(delta.partial_json)
        return []
      }
      return []
    }
    if (ev.type === 'content_block_stop') {
      const index = numberOf(ev.index)
      const block = index == null ? undefined : this.blocks.get(index)
      if (!block || block.type !== 'tool_use' || !block.id || !block.name) return []
      let input: unknown = {}
      if (block.json) {
        try {
          input = JSON.parse(block.json) as unknown
        } catch {
          return []
        }
      }
      return this.announceTool(block.id, block.name, input)
    }
    if (ev.type === 'message_stop') {
      this.messageClosed = true
      return [{ type: 'message_done', messageId: this.messageId || 'msg' }]
    }
    return []
  }

  private assistant(row: Record<string, unknown>): AgentEvent[] {
    const message = recordOf(row.message) ?? row
    const id = stringOf(message.id) || this.messageId || 'msg'
    this.messageId = id
    const content = Array.isArray(message.content) ? message.content : []
    const out: AgentEvent[] = []
    let text = ''
    let thinking = ''
    for (const part of content) {
      const block = recordOf(part)
      if (!block) continue
      if (block.type === 'text') text += stringOf(block.text)
      else if (block.type === 'thinking') thinking += stringOf(block.thinking)
      else if (block.type === 'tool_use') {
        const toolId = stringOf(block.id)
        const name = stringOf(block.name)
        if (toolId && name) out.push(...this.announceTool(toolId, name, block.input ?? {}))
      }
    }
    const textGap = gap(this.streamedText, text)
    const thinkGap = gap(this.streamedThinking, thinking)
    if (textGap) out.unshift({ type: 'text_delta', messageId: id, text: textGap })
    if (thinkGap) out.unshift({ type: 'thinking_delta', messageId: id, text: thinkGap })
    this.streamedText = text || this.streamedText
    this.streamedThinking = thinking || this.streamedThinking
    if (!this.messageClosed) out.push({ type: 'message_done', messageId: id })
    this.messageClosed = true
    return out
  }

  private user(row: Record<string, unknown>): AgentEvent[] {
    const message = recordOf(row.message) ?? row
    const content = Array.isArray(message.content) ? message.content : []
    const out: AgentEvent[] = []
    for (const part of content) {
      const block = recordOf(part)
      if (!block || block.type !== 'tool_result') continue
      const id = stringOf(block.tool_use_id)
      if (!id) continue
      const output = toolOutput(block.content)
      const ok = block.is_error !== true
      out.push({ type: 'tool_result', id, ok, output })
    }
    return out
  }

  private result(row: Record<string, unknown>): AgentEvent[] {
    const text = stringOf(row.result) || stringOf(row.error)
    const status = numberOf(row.api_error_status)
    if (row.is_error === true) {
      if (status === 429 || /limit/i.test(text)) {
        return [{ type: 'error', kind: 'usage_limit', message: text || 'Claude usage limit reached.', resetsAt: numberOf(row.resets_at) }]
      }
      if (/auth|not logged|login/i.test(text)) {
        return [{ type: 'error', kind: 'auth', message: text || 'Claude login expired.' }]
      }
      return [{ type: 'error', kind: 'protocol', message: text || 'The agent returned an error.' }]
    }
    return [
      {
        type: 'turn_done',
        durationMs: numberOf(row.duration_ms) ?? numberOf(row.durationMs) ?? 0,
        costUsd: numberOf(row.total_cost_usd) ?? numberOf(row.cost_usd),
        stopReason: stringOf(row.stop_reason) || stringOf(row.subtype) || 'end_turn'
      }
    ]
  }

  private control(row: Record<string, unknown>): AgentEvent[] {
    const request = recordOf(row.request) ?? row
    if (request.subtype !== 'can_use_tool') return []
    const requestId = stringOf(row.request_id) || stringOf(request.request_id)
    if (!requestId) return []
    return [
      {
        type: 'permission_request',
        requestId,
        toolUseId: stringOf(request.tool_use_id),
        tool: stringOf(request.tool_name) || 'tool',
        input: request.input ?? {},
        suggestions: Array.isArray(request.permission_suggestions) ? request.permission_suggestions : undefined,
        description: stringOf(request.description) || undefined
      }
    ]
  }

  private announceTool(id: string, name: string, input: unknown): AgentEvent[] {
    if (this.announcedTools.has(id)) return []
    this.announcedTools.add(id)
    return [{ type: 'tool_use', id, name, input }]
  }
}

function gap(streamed: string, final: string): string {
  if (!final) return ''
  if (!streamed) return final
  if (final.startsWith(streamed)) return final.slice(streamed.length)
  if (streamed.startsWith(final)) return ''
  return ''
}

function toolOutput(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        const block = recordOf(part)
        if (!block) return typeof part === 'string' ? part : ''
        return stringOf(block.text) || stringOf(block.content)
      })
      .filter(Boolean)
      .join('\n')
  }
  if (content == null) return ''
  return JSON.stringify(content)
}

function recordOf(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
}

function stringOf(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

function numberOf(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined
}

export function isContextLostMessage(message: string): boolean {
  return /session/i.test(message) && /not found|unknown|expired|lost/i.test(message)
}
