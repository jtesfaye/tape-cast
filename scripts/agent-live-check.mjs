// Manual protocol check against the installed `claude` CLI. Not part of `npm test` or `npm run smoke`.
// One short turn plus one Write approval, about $0.05. Exits non-zero on protocol mismatch.
// Never passes --dangerously-skip-permissions and never reads credentials.
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

function findClaude() {
  if (process.env.CLAUDE_BIN && existsSync(process.env.CLAUDE_BIN)) return process.env.CLAUDE_BIN
  const home = process.env.HOME || process.env.USERPROFILE || ''
  const names = process.platform === 'win32' ? ['claude.cmd', 'claude.exe', 'claude'] : ['claude']
  const extra = process.platform === 'win32'
    ? [join(home, '.local', 'bin'), join(process.env.APPDATA || '', 'npm')]
    : [join(home, '.local', 'bin'), '/usr/local/bin', '/opt/homebrew/bin']
  const sep = process.platform === 'win32' ? ';' : ':'
  const dirs = [...extra, ...(process.env.PATH || '').split(sep)]
  for (const dir of dirs) {
    for (const name of names) {
      const full = join(dir, name)
      if (dir && existsSync(full)) return full
    }
  }
  return null
}

const command = findClaude()
if (!command) {
  console.error('agent:live-check: claude CLI not found')
  process.exit(1)
}

const cwd = mkdtempSync(join(tmpdir(), 'claude-live-'))
const args = [
  '-p',
  '--input-format', 'stream-json',
  '--output-format', 'stream-json',
  '--verbose',
  '--include-partial-messages',
  '--permission-prompt-tool', 'stdio',
  '--allowedTools', 'Read'
]
if (args.some((a) => a.includes('dangerously-skip-permissions'))) {
  console.error('refusing skip-permissions')
  process.exit(1)
}

const child = spawn(command, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'] })
let buf = ''
let sawText = false
let sawResult = false
let sawPermission = false
let askedWrite = false
const timer = setTimeout(() => {
  child.kill('SIGTERM')
  console.error('agent:live-check: timed out')
  process.exit(1)
}, 90_000)

child.stdout.on('data', (chunk) => {
  buf += String(chunk)
  const lines = buf.split(/\n/)
  buf = lines.pop() || ''
  for (const line of lines) {
    if (!line.trim()) continue
    let row
    try {
      row = JSON.parse(line)
    } catch {
      continue
    }
    if (row.type === 'stream_event' && row.event?.delta?.type === 'text_delta') sawText = true
    if (row.type === 'assistant') sawText = true
    if (row.type === 'result' && row.is_error) {
      console.error(`agent:live-check: result error: ${String(row.result || '').slice(0, 200)}`)
      child.kill('SIGTERM')
      process.exit(1)
    }
    if (row.type === 'result') {
      sawResult = true
      if (!askedWrite) {
        askedWrite = true
        child.stdin.write(`${JSON.stringify({
          type: 'user',
          message: { role: 'user', content: [{ type: 'text', text: 'Create notes.txt with the single word ok using the Write tool. Do not use Bash.' }] }
        })}\n`)
      } else if (sawPermission) {
        child.stdin.end()
      }
    }
    if (row.type === 'control_request' && row.request?.subtype === 'can_use_tool') {
      sawPermission = true
      const reply = {
        type: 'control_response',
        response: {
          subtype: 'success',
          request_id: row.request_id,
          response: { behavior: 'allow', updatedInput: row.request.input || {} }
        }
      }
      child.stdin.write(`${JSON.stringify(reply)}\n`)
    }
  }
})

child.on('exit', (code) => {
  clearTimeout(timer)
  if (!sawText || !sawResult) {
    console.error(`agent:live-check: missing events text=${sawText} result=${sawResult} permission=${sawPermission} exit=${code}`)
    process.exit(1)
  }
  console.log(`agent:live-check: ok text=1 result=1 permission=${sawPermission ? 1 : 0}`)
  process.exit(sawPermission ? 0 : 1)
})

child.stdin.write(`${JSON.stringify({
  type: 'user',
  message: { role: 'user', content: [{ type: 'text', text: 'Reply with the single word pong. Do not use tools.' }] }
})}\n`)
