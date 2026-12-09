/** Build the `claude` argv. `--dangerously-skip-permissions` is never emitted. */

const SKIP = '--dangerously-skip-permissions'
/** Model ids, resume ids, and allow-list entries such as `Bash(npm:*)`. No leading dash, no skip flag. */
const TOKEN = /^[A-Za-z0-9._:@/\\+*()[\]-]{1,180}$/

function token(value: string, label: string): string {
  if (!TOKEN.test(value) || value.startsWith('-') || value.includes(SKIP)) {
    throw new Error(`invalid ${label}`)
  }
  return value
}

export function buildClaudeArgs(opts: {
  resumeId?: string
  model?: string
  effort?: string
  allowedTools: readonly string[]
}): string[] {
  const args = [
    '-p',
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--permission-prompt-tool',
    'stdio'
  ]
  if (opts.resumeId) args.push('--resume', token(opts.resumeId, 'resume id'))
  if (opts.model) args.push('--model', token(opts.model, 'model'))
  if (opts.effort) args.push('--effort', token(opts.effort, 'effort'))
  const tools = opts.allowedTools.filter(
    (t) => TOKEN.test(t) && !t.includes('dangerously-skip-permissions') && !t.startsWith('-')
  )
  if (tools.length) args.push('--allowedTools', tools.join(','))
  if (args.some((a) => a.includes('dangerously-skip-permissions'))) {
    throw new Error('refusing to pass --dangerously-skip-permissions')
  }
  return args
}

const UNSAFE = /["&|<>^%\n\r]/

/**
 * Spawn plan. `.cmd` / `.bat` on Windows go through `cmd.exe /d /s /c` because Node cannot
 * spawn them directly. `shell: true` is never used. The command and args are quote-checked.
 */
export function spawnPlan(
  platform: NodeJS.Platform,
  command: string,
  args: string[],
  comSpec = 'cmd.exe'
): { file: string; args: string[] } {
  if (platform === 'win32' && /\.(cmd|bat)$/i.test(command)) {
    if (UNSAFE.test(command) || args.some((a) => UNSAFE.test(a))) throw new Error('unsafe claude command')
    const quote = (s: string) => `"${s}"`
    return { file: comSpec, args: ['/d', '/s', '/c', [quote(command), ...args.map(quote)].join(' ')] }
  }
  if (UNSAFE.test(command)) throw new Error('unsafe claude command')
  return { file: command, args }
}
