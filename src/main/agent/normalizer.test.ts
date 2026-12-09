import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { NdjsonReader } from './ndjson'
import { ClaudeNormalizer } from './normalizer'

const fixture = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'turn.ndjson'), 'utf8')

function events(text: string) {
  const reader = new NdjsonReader()
  const norm = new ClaudeNormalizer()
  const raw = [...reader.push(text), ...reader.flush()]
  return raw.flatMap((row) => norm.push(row))
}

describe('Claude stream-json normalizer', () => {
  it('maps a recorded turn: text, thinking, tool pair, rate limit, result; unknown types vanish', () => {
    const got = events(fixture)
    expect(got.map((e) => e.type)).toEqual([
      'session',
      'rate_limit',
      'text_delta',
      'text_delta',
      'thinking_delta',
      'tool_use',
      'message_done',
      'tool_result',
      'turn_done'
    ])
    expect(got[0]).toMatchObject({ type: 'session', agentSessionId: 'sess-1', model: 'claude-sonnet-5' })
    expect(got.find((e) => e.type === 'tool_use')).toMatchObject({
      id: 'toolu_1',
      name: 'Edit',
      input: { file_path: 'indicators/ema.py', old_string: 'a', new_string: 'b' }
    })
    expect(got.find((e) => e.type === 'tool_result')).toMatchObject({ id: 'toolu_1', ok: true, output: 'ok' })
    expect(got.find((e) => e.type === 'turn_done')).toMatchObject({ durationMs: 1200, costUsd: 0.02, stopReason: 'end_turn' })
    const limit = got.find((e) => e.type === 'rate_limit')
    expect(limit).toMatchObject({ status: 'allowed', utilization: 0.42 })
  })

  it('fills text the stream missed and does not duplicate what already streamed', () => {
    const norm = new ClaudeNormalizer()
    const first = norm.push({
      type: 'stream_event',
      event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hello' } }
    })
    expect(first).toEqual([{ type: 'text_delta', messageId: 'msg', text: 'Hello' }])
    const rest = norm.push({
      type: 'assistant',
      message: { id: 'msg', content: [{ type: 'text', text: 'Hello there' }] }
    })
    expect(rest.filter((e) => e.type === 'text_delta')).toEqual([{ type: 'text_delta', messageId: 'msg', text: ' there' }])
  })

  it('maps a permission request, a 429, and an auth failure', () => {
    const norm = new ClaudeNormalizer()
    expect(
      norm.push({
        type: 'control_request',
        request_id: 'req_1',
        request: {
          subtype: 'can_use_tool',
          tool_name: 'Bash',
          input: { command: 'curl x' },
          tool_use_id: 'toolu_9',
          permission_suggestions: [{ type: 'setMode', mode: 'acceptEdits' }],
          description: 'Run curl'
        }
      })
    ).toEqual([
      {
        type: 'permission_request',
        requestId: 'req_1',
        toolUseId: 'toolu_9',
        tool: 'Bash',
        input: { command: 'curl x' },
        suggestions: [{ type: 'setMode', mode: 'acceptEdits' }],
        description: 'Run curl'
      }
    ])
    expect(
      norm.push({ type: 'result', is_error: true, api_error_status: 429, result: "You've hit your 5-hour limit" })
    ).toEqual([{ type: 'error', kind: 'usage_limit', message: "You've hit your 5-hour limit", resetsAt: undefined }])
    expect(norm.push({ type: 'result', is_error: true, result: 'Not logged in. Please run claude auth login' })[0]).toMatchObject({
      type: 'error',
      kind: 'auth'
    })
    expect(norm.push({ type: 'future_event', hello: true })).toEqual([])
  })
})
