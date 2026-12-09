import { findScriptRefs, safeHttpUrl, type ScriptRef } from './paths'

/** Block model for streaming GitHub-flavored markdown. Rendered as React text, never as HTML. */

export type Inline =
  | { type: 'text'; text: string }
  | { type: 'code'; text: string }
  | { type: 'strong'; text: string }
  | { type: 'em'; text: string }
  | { type: 'link'; text: string; href: string }
  | { type: 'file'; text: string; path: string; line: number | null }

export type Block =
  | { type: 'heading'; level: number; inlines: Inline[] }
  | { type: 'paragraph'; inlines: Inline[] }
  | { type: 'quote'; inlines: Inline[] }
  | { type: 'list'; ordered: boolean; items: { task?: boolean; checked?: boolean; inlines: Inline[] }[] }
  | { type: 'code'; lang: string; text: string }
  | { type: 'table'; header: string[]; rows: string[][] }
  | { type: 'hr' }

const FENCE = /^```([\w+-]*)\s*$/
const HEAD = /^(#{1,6})\s+(.*)$/
const HR = /^(?:---|\*\*\*|___)\s*$/
const UL = /^[-*+]\s+(.*)$/
const OL = /^\d+[.)]\s+(.*)$/
const TASK = /^\[([ xX])\]\s+(.*)$/
const QUOTE = /^>\s?(.*)$/
const TABLE_SEP = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/

function splitRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '')
  return trimmed.split('|').map((c) => c.trim())
}

/** Strip raw HTML tags so they cannot become markup. The characters stay visible as text. */
export function stripHtml(text: string): string {
  return text.replace(/<\/?[a-zA-Z][^>\n]*>/g, (tag) => tag.replace(/</g, '‹').replace(/>/g, '›'))
}

export function parseMarkdown(source: string): Block[] {
  const lines = stripHtml(source).replace(/\r\n/g, '\n').split('\n')
  const blocks: Block[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    const fence = FENCE.exec(line)
    if (fence) {
      const lang = fence[1] || ''
      const body: string[] = []
      i++
      while (i < lines.length && !FENCE.test(lines[i])) {
        body.push(lines[i])
        i++
      }
      if (i < lines.length) i++
      blocks.push({ type: 'code', lang, text: body.join('\n') })
      continue
    }
    if (HR.test(line)) {
      blocks.push({ type: 'hr' })
      i++
      continue
    }
    const heading = HEAD.exec(line)
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1].length, inlines: parseInlines(heading[2]) })
      i++
      continue
    }
    if (QUOTE.test(line)) {
      const bits: string[] = []
      while (i < lines.length && QUOTE.test(lines[i])) {
        bits.push(QUOTE.exec(lines[i])![1])
        i++
      }
      blocks.push({ type: 'quote', inlines: parseInlines(bits.join(' ')) })
      continue
    }
    if (UL.test(line) || OL.test(line)) {
      const ordered = OL.test(line)
      const items: { task?: boolean; checked?: boolean; inlines: Inline[] }[] = []
      while (i < lines.length && (UL.test(lines[i]) || OL.test(lines[i]))) {
        const raw = (UL.exec(lines[i]) ?? OL.exec(lines[i]))![1]
        const task = TASK.exec(raw)
        if (task) items.push({ task: true, checked: task[1].toLowerCase() === 'x', inlines: parseInlines(task[2]) })
        else items.push({ inlines: parseInlines(raw) })
        i++
      }
      blocks.push({ type: 'list', ordered, items })
      continue
    }
    if (line.includes('|') && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1])) {
      const header = splitRow(line)
      i += 2
      const rows: string[][] = []
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
        rows.push(splitRow(lines[i]))
        i++
      }
      blocks.push({ type: 'table', header, rows })
      continue
    }
    if (!line.trim()) {
      i++
      continue
    }
    const para: string[] = [line]
    i++
    while (
      i < lines.length &&
      lines[i].trim() &&
      !FENCE.test(lines[i]) &&
      !HEAD.test(lines[i]) &&
      !UL.test(lines[i]) &&
      !OL.test(lines[i]) &&
      !QUOTE.test(lines[i]) &&
      !HR.test(lines[i])
    ) {
      para.push(lines[i])
      i++
    }
    blocks.push({ type: 'paragraph', inlines: parseInlines(para.join(' ')) })
  }
  return blocks
}

export function parseInlines(text: string): Inline[] {
  const out: Inline[] = []
  const re = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*\n]+\*)|(\[[^\]]+\]\([^)\s]+\))|((?:indicators|strategies)\/[A-Za-z0-9_.-]+\.py(?::\d+)?)/g
  let last = 0
  for (const m of text.matchAll(re)) {
    const at = m.index ?? 0
    if (at > last) out.push({ type: 'text', text: text.slice(last, at) })
    const token = m[0]
    if (m[1]) out.push({ type: 'code', text: token.slice(1, -1) })
    else if (m[2]) out.push({ type: 'strong', text: token.slice(2, -2) })
    else if (m[3]) out.push({ type: 'em', text: token.slice(1, -1) })
    else if (m[4]) {
      const label = token.slice(1, token.indexOf(']'))
      const href = token.slice(token.indexOf('](') + 2, -1)
      const safe = safeHttpUrl(href)
      if (safe) out.push({ type: 'link', text: label, href: safe })
      else out.push({ type: 'text', text: token })
    } else if (m[5]) {
      const refs: ScriptRef[] = findScriptRefs(token)
      const ref = refs[0]
      if (ref) out.push({ type: 'file', text: token, path: ref.path, line: ref.line })
      else out.push({ type: 'text', text: token })
    }
    last = at + token.length
  }
  if (last < text.length) out.push({ type: 'text', text: text.slice(last) })
  return out.length ? out : [{ type: 'text', text }]
}
