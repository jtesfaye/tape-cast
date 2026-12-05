/**
 * A small Python tokenizer for the read-only script viewer (no dependency, one pass, line-oriented).
 * It is a highlighter, not a parser: good enough to color keywords, strings (incl. f/r/b prefixes and
 * triple-quoted strings spanning lines), numbers, comments, decorators and def/class names.
 */
export type TokenKind = 'plain' | 'keyword' | 'builtin' | 'string' | 'number' | 'comment' | 'decorator' | 'def' | 'op'

export interface Token {
  text: string
  kind: TokenKind
}

const KEYWORDS = new Set(
  ('False None True and as assert async await break class continue def del elif else except finally for from ' +
    'global if import in is lambda nonlocal not or pass raise return try while with yield match case').split(' ')
)
const BUILTINS = new Set(
  ('abs all any bool dict enumerate filter float int isinstance len list map max min print range reversed round ' +
    'set sorted str sum tuple type zip self cls').split(' ')
)
const NUMBER = /^(?:0[xX][0-9a-fA-F_]+|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][+-]?\d+)?j?)/
const IDENT = /^[A-Za-z_]\w*/
const STRING_PREFIX = /^[rRbBfFuU]{1,2}(?=["'])/

/** Tokenize a whole file; returns one token array per source line. */
export function highlightPython(source: string): Token[][] {
  const out: Token[][] = []
  let inTriple: string | null = null // the closing delimiter while inside a triple-quoted string
  let afterDef = false

  for (const line of source.split('\n')) {
    const toks: Token[] = []
    const push = (text: string, kind: TokenKind): void => {
      if (!text) return
      const last = toks[toks.length - 1]
      if (last && last.kind === kind && kind !== 'def') last.text += text
      else toks.push({ text, kind })
    }
    let i = 0
    while (i < line.length) {
      if (inTriple) {
        const end = line.indexOf(inTriple, i)
        if (end < 0) {
          push(line.slice(i), 'string')
          i = line.length
        } else {
          push(line.slice(i, end + 3), 'string')
          i = end + 3
          inTriple = null
        }
        continue
      }
      const rest = line.slice(i)
      const ch = line[i]
      if (ch === '#') {
        push(rest, 'comment')
        break
      }
      const prefix = STRING_PREFIX.exec(rest)
      const q = prefix ? rest[prefix[0].length] : ch
      if (q === '"' || q === "'") {
        const start = i + (prefix ? prefix[0].length : 0)
        const triple = line.startsWith(q.repeat(3), start)
        if (triple) {
          const delim = q.repeat(3)
          const end = line.indexOf(delim, start + 3)
          if (end < 0) {
            push(line.slice(i), 'string')
            inTriple = delim
            i = line.length
          } else {
            push(line.slice(i, end + 3), 'string')
            i = end + 3
          }
        } else {
          let j = start + 1
          while (j < line.length && line[j] !== q) j += line[j] === '\\' ? 2 : 1
          push(line.slice(i, Math.min(j + 1, line.length)), 'string')
          i = Math.min(j + 1, line.length)
        }
        continue
      }
      if (ch === '@' && /^\s*$/.test(line.slice(0, i))) {
        const m = /^@[\w.]*/.exec(rest)!
        push(m[0], 'decorator')
        i += m[0].length
        continue
      }
      const prev = i > 0 ? line[i - 1] : ' '
      if (!/[\w.]/.test(prev) || ch === '.') {
        const num = NUMBER.exec(rest)
        if (num && (/\d/.test(ch) || (ch === '.' && /\d/.test(rest[1] ?? '')))) {
          push(num[0], 'number')
          i += num[0].length
          continue
        }
      }
      const id = IDENT.exec(rest)
      if (id) {
        const w = id[0]
        if (afterDef) {
          push(w, 'def')
          afterDef = false
        } else if (KEYWORDS.has(w)) {
          push(w, 'keyword')
          afterDef = w === 'def' || w === 'class'
        } else if (BUILTINS.has(w)) push(w, 'builtin')
        else push(w, 'plain')
        i += w.length
        continue
      }
      push(ch, /\s/.test(ch) ? 'plain' : 'op')
      i++
    }
    out.push(toks)
  }
  return out
}
