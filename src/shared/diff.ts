/** Unified diffs built from Claude Code Edit / Write / MultiEdit tool inputs. */

export interface DiffStats {
  path: string | null
  created: boolean
  added: number
  removed: number
  text: string
  summary: string
}

interface HunkLine {
  op: ' ' | '+' | '-'
  line: string
}

const MAX_CELLS = 160_000

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
}

export function toolPath(input: unknown): string | null {
  const r = asRecord(input)
  if (!r) return null
  for (const key of ['file_path', 'path', 'filePath', 'notebook_path']) {
    if (typeof r[key] === 'string' && r[key]) return r[key] as string
  }
  return null
}

export function baseName(path: string): string {
  const parts = path.split(/[\\/]/)
  return parts[parts.length - 1] || path
}

function diffLines(a: string[], b: string[]): HunkLine[] {
  if (a.length * b.length > MAX_CELLS) {
    return [...a.map((line) => ({ op: '-' as const, line })), ...b.map((line) => ({ op: '+' as const, line }))]
  }
  const n = a.length
  const m = b.length
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
    }
  }
  const out: HunkLine[] = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ op: ' ', line: a[i] })
      i++
      j++
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ op: '-', line: a[i] })
      i++
    } else {
      out.push({ op: '+', line: b[j] })
      j++
    }
  }
  while (i < n) out.push({ op: '-', line: a[i++] })
  while (j < m) out.push({ op: '+', line: b[j++] })
  return out
}

function render(path: string, lines: HunkLine[]): { text: string; added: number; removed: number } {
  let added = 0
  let removed = 0
  const body = lines.map((l) => {
    if (l.op === '+') added++
    else if (l.op === '-') removed++
    return `${l.op}${l.line}`
  })
  return { text: [`--- ${path}`, `+++ ${path}`, ...body].join('\n'), added, removed }
}

function count(oldText: string, newText: string, path: string): { text: string; added: number; removed: number } {
  return render(path, diffLines(oldText.split('\n'), newText.split('\n')))
}

function editPair(input: unknown): { path: string | null; oldText: string; newText: string } | null {
  const r = asRecord(input)
  if (!r) return null
  if (typeof r.old_string === 'string' || typeof r.new_string === 'string') {
    return { path: toolPath(r), oldText: String(r.old_string ?? ''), newText: String(r.new_string ?? '') }
  }
  return null
}

export function describeTool(name: string, input: unknown, output?: string, ok?: boolean): DiffStats & { command?: string; detail?: string } {
  const path = toolPath(input)
  const file = path ? displayPath(path) : name
  if (name === 'Write') {
    const content = String(asRecord(input)?.content ?? asRecord(input)?.contents ?? '')
    const rendered = count('', content, file)
    return {
      path,
      created: true,
      added: rendered.added,
      removed: 0,
      text: rendered.text,
      summary: `Created ${file}`
    }
  }
  if (name === 'Edit' || name === 'MultiEdit') {
    const edits = name === 'MultiEdit' && Array.isArray(asRecord(input)?.edits) ? (asRecord(input)!.edits as unknown[]) : [input]
    let added = 0
    let removed = 0
    const parts: string[] = []
    for (const edit of edits) {
      const pair = editPair(edit)
      if (!pair) continue
      const rendered = count(pair.oldText, pair.newText, file)
      added += rendered.added
      removed += rendered.removed
      parts.push(rendered.text)
    }
    const created = removed === 0 && added > 0 && !editPair(input)?.oldText
    return {
      path,
      created,
      added,
      removed,
      text: parts.join('\n'),
      summary: created ? `Created ${file}` : `Edited ${file} +${added} −${removed}`
    }
  }
  if (name === 'Bash') {
    const command = String(asRecord(input)?.command ?? '')
    const exit = ok === false ? 'failed' : ok === true ? 'exit 0' : 'running'
    return {
      path: null,
      created: false,
      added: 0,
      removed: 0,
      text: output ?? '',
      summary: `Ran \`${oneLine(command) || 'command'}\` · ${exit}`,
      command
    }
  }
  if (name === 'Read' || name === 'Grep' || name === 'Glob' || name === 'LS') {
    return {
      path,
      created: false,
      added: 0,
      removed: 0,
      text: output ?? JSON.stringify(input, null, 2),
      summary: readSummary(name, input, output),
      detail: output
    }
  }
  return {
    path,
    created: false,
    added: 0,
    removed: 0,
    text: [input === undefined ? '' : JSON.stringify(input, null, 2), output ?? ''].filter(Boolean).join('\n'),
    summary: `Used ${name}`
  }
}

function oneLine(s: string): string {
  return s.replace(/\s+/g, ' ').trim().slice(0, 80)
}

export function displayPath(path: string): string {
  const norm = path.replace(/\\/g, '/')
  const m = /(?:^|\/)((?:indicators|strategies)\/[^/]+\.py)$/.exec(norm)
  return m ? m[1] : baseName(path)
}

function readSummary(name: string, input: unknown, output?: string): string {
  if (name === 'Grep') {
    const pat = String(asRecord(input)?.pattern ?? asRecord(input)?.query ?? '')
    return `Searched "${oneLine(pat)}"`
  }
  if (name === 'Glob' || name === 'LS') {
    const pat = String(asRecord(input)?.pattern ?? asRecord(input)?.path ?? '')
    return name === 'LS' ? `Listed ${oneLine(pat) || 'files'}` : `Searched ${oneLine(pat) || 'files'}`
  }
  const paths = collectPaths(output) 
  if (paths.length > 1) return `Read ${paths.length} files`
  if (paths.length === 1) return `Read ${displayPath(paths[0])}`
  const p = toolPath(input)
  return p ? `Read ${displayPath(p)}` : 'Read a file'
}

function collectPaths(output?: string): string[] {
  if (!output) return []
  return output
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.endsWith('.py') || l.includes('/'))
    .slice(0, 20)
}

export function isEditTool(name: string): boolean {
  return name === 'Edit' || name === 'Write' || name === 'MultiEdit'
}

export function editedScriptPaths(messages: { role: string; blocks?: { type: string; name?: string; input?: unknown }[] }[]): string[] {
  const out: string[] = []
  for (const message of messages) {
    if (message.role !== 'assistant' || !message.blocks) continue
    for (const block of message.blocks) {
      if (block.type === 'tool' && block.name && isEditTool(block.name)) {
        const path = toolPath(block.input)
        if (isScriptPath(path)) out.push(path!)
      }
    }
  }
  return out
}

export function isScriptPath(path: string | null | undefined): boolean {
  if (!path) return false
  const norm = path.replace(/\\/g, '/')
  return /(?:^|\/)(?:indicators|strategies)\/[^/]+\.py$/.test(norm) && !norm.split('/').includes('..')
}
