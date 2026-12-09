import { describe, expect, it } from 'vitest'
import { TOOL_OUTPUT_LIMIT, type ChatMessage } from './agent'
import { appendUser, autoTitle, reduceEvent, resolvePermission, summaryOf, emptyTranscript, previewOf } from './transcript'

const now = 1_700_000_000_000

describe('transcript reducer', () => {
  it('streams text into one assistant message and finishes the turn', () => {
    let s = emptyTranscript()
    s = reduceEvent(s, { type: 'text_delta', messageId: 'm1', text: 'Hello ' }, now)
    s = reduceEvent(s, { type: 'text_delta', messageId: 'm1', text: 'there' }, now)
    s = reduceEvent(s, { type: 'turn_done', durationMs: 40, costUsd: 0.01, stopReason: 'end_turn' }, now + 40)
    expect(s.status).toBe('idle')
    const msg = s.messages[0] as ChatMessage
    expect(msg.blocks).toEqual([{ type: 'text', text: 'Hello there' }])
    expect(msg.durationMs).toBe(40)
    expect(msg.costUsd).toBe(0.01)
    expect(s.preview).toBe('Hello there')
  })

  it('pairs tool_use with tool_result and truncates large output', () => {
    let s = emptyTranscript()
    s = reduceEvent(s, { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'npm test' } }, now)
    const big = 'x'.repeat(TOOL_OUTPUT_LIMIT + 50)
    s = reduceEvent(s, { type: 'tool_result', id: 't1', ok: true, output: big }, now)
    const tool = (s.messages[0] as ChatMessage).blocks[0]
    expect(tool.type).toBe('tool')
    if (tool.type !== 'tool') return
    expect(tool.ok).toBe(true)
    expect(tool.outputTruncated).toBe(true)
    expect(tool.outputOriginalLength).toBe(big.length)
    expect(tool.output!.length).toBeLessThan(big.length)
  })

  it('a permission request pauses the turn and a reply records allow or deny once', () => {
    let s = reduceEvent(emptyTranscript(), {
      type: 'permission_request',
      requestId: 'r1',
      toolUseId: 't1',
      tool: 'Bash',
      input: { command: 'rm -rf /' }
    }, now)
    expect(s.status).toBe('awaiting-approval')
    s = resolvePermission(s, 'r1', false, 'no')
    expect(s.status).toBe('running')
    const block = (s.messages[0] as ChatMessage).blocks[0]
    expect(block).toMatchObject({ type: 'permission', state: 'denied', message: 'no' })
    const again = resolvePermission(s, 'r1', true)
    expect((again.messages[0] as ChatMessage).blocks[0]).toMatchObject({ state: 'denied' })
  })

  it('maps usage-limit and interrupt onto notices', () => {
    const limited = reduceEvent(emptyTranscript(), { type: 'error', kind: 'usage_limit', message: 'limit', resetsAt: 10 }, now)
    expect(limited.status).toBe('error')
    expect(limited.messages[0]).toMatchObject({ role: 'notice', kind: 'usage-limit' })
    const stopped = reduceEvent(emptyTranscript(), { type: 'interrupted' }, now)
    expect(stopped.status).toBe('interrupted')
  })

  it('queues do not change the preview, and a summary quotes the last messages', () => {
    const user: ChatMessage = { id: 'u', role: 'user', createdAt: now, blocks: [{ type: 'text', text: 'fix the zone' }], queued: true }
    const s = appendUser(emptyTranscript(), user)
    expect(s.preview).toBe('')
    expect(s.status).toBe('idle')
    const sent = appendUser(emptyTranscript(), { ...user, queued: false })
    expect(previewOf(sent.messages)).toBe('fix the zone')
    expect(autoTitle('  hello   world  ')).toBe('hello world')
    expect(summaryOf(sent.messages)).toContain('> user: fix the zone')
  })
})
