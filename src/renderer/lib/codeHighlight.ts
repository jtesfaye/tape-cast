import { highlightPython, type Token } from './pythonHighlight'

const TS_KEYWORDS = new Set('const let var function return if else for while class interface type export import from new async await typeof as'.split(' '))

function paint(line: string, kind: Token['kind']): Token[] {
  return line ? [{ text: line, kind }] : []
}

/** A tiny highlighter. Python reuses the script viewer tokenizer; other languages are best-effort. */
export function highlightSource(lang: string, source: string): Token[][] {
  const l = lang.toLowerCase()
  if (l === 'python' || l === 'py') return highlightPython(source)
  if (l === 'json') return source.split('\n').map(highlightJsonLine)
  if (l === 'ts' || l === 'tsx' || l === 'typescript' || l === 'js' || l === 'javascript') return source.split('\n').map(highlightTsLine)
  if (l === 'bash' || l === 'sh' || l === 'shell' || l === 'zsh') return source.split('\n').map(highlightBashLine)
  return source.split('\n').map((line) => paint(line, 'plain'))
}

function highlightJsonLine(line: string): Token[] {
  const out: Token[] = []
  const re = /("(?:\\.|[^"\\])*")\s*:|("(?:\\.|[^"\\])*")|\b(true|false|null)\b|-?\d+(?:\.\d+)?/g
  let last = 0
  for (const m of line.matchAll(re)) {
    const at = m.index ?? 0
    if (at > last) out.push({ text: line.slice(last, at), kind: 'plain' })
    if (m[1]) out.push({ text: m[1], kind: 'def' })
    else if (m[2]) out.push({ text: m[2], kind: 'string' })
    else if (m[3]) out.push({ text: m[3], kind: 'keyword' })
    else out.push({ text: m[0], kind: 'number' })
    last = at + m[0].length
  }
  if (last < line.length) out.push({ text: line.slice(last), kind: 'plain' })
  return out.length ? out : paint(line, 'plain')
}

function highlightTsLine(line: string): Token[] {
  if (line.trim().startsWith('//')) return [{ text: line, kind: 'comment' }]
  const out: Token[] = []
  const re = /(\/\/.*$)|(`(?:\\.|[^`])*`)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|\b(\d+)\b|\b([A-Za-z_]\w*)\b/g
  let last = 0
  for (const m of line.matchAll(re)) {
    const at = m.index ?? 0
    if (at > last) out.push({ text: line.slice(last, at), kind: 'plain' })
    if (m[1]) out.push({ text: m[1], kind: 'comment' })
    else if (m[2] || m[3]) out.push({ text: m[2] || m[3], kind: 'string' })
    else if (m[4]) out.push({ text: m[4], kind: 'number' })
    else out.push({ text: m[5], kind: TS_KEYWORDS.has(m[5]) ? 'keyword' : 'plain' })
    last = at + m[0].length
  }
  if (last < line.length) out.push({ text: line.slice(last), kind: 'plain' })
  return out.length ? out : paint(line, 'plain')
}

function highlightBashLine(line: string): Token[] {
  if (line.trim().startsWith('#')) return [{ text: line, kind: 'comment' }]
  const out: Token[] = []
  const re = /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(#[^\n]*)/g
  let last = 0
  for (const m of line.matchAll(re)) {
    const at = m.index ?? 0
    if (at > last) out.push({ text: line.slice(last, at), kind: 'plain' })
    out.push({ text: m[0], kind: m[2] ? 'comment' : 'string' })
    last = at + m[0].length
  }
  if (last < line.length) out.push({ text: line.slice(last), kind: 'plain' })
  return out.length ? out : paint(line, 'plain')
}
