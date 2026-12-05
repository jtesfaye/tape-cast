import { describe, expect, it } from 'vitest'
import { highlightPython, type Token } from './pythonHighlight'

const kinds = (line: Token[]): string => line.map((t) => `${t.kind}:${t.text}`).join('|')
const first = (src: string) => highlightPython(src)[0]

describe('highlightPython', () => {
  it('keywords, def names, builtins and numbers', () => {
    const toks = first('def compute(df, params):')
    expect(toks.find((t) => t.text === 'def')?.kind).toBe('keyword')
    expect(toks.find((t) => t.text === 'compute')?.kind).toBe('def')
    expect(toks.find((t) => t.text === 'df')?.kind).toBe('plain')
    expect(first('x = len(a) + 3.5e2')?.filter((t) => t.kind === 'number').map((t) => t.text)).toEqual(['3.5e2'])
    expect(first('return len(x)').filter((t) => t.kind === 'builtin').map((t) => t.text)).toEqual(['len'])
    expect(first('class Foo(Base):').find((t) => t.text === 'Foo')?.kind).toBe('def')
  })

  it('strings incl. prefixes, escapes and quotes inside comments', () => {
    expect(kinds(first(`x = f"a{b}\\"c" + 'd'`))).toContain('string:f"a{b}\\"c"')
    expect(first(`r'\\d+'`)[0]).toEqual({ text: `r'\\d+'`, kind: 'string' })
    const c = first(`y = 1  # it's "fine"`)
    expect(c[c.length - 1]).toEqual({ text: `# it's "fine"`, kind: 'comment' })
    expect(first('"unterminated')[0].kind).toBe('string')
  })

  it('triple-quoted strings span lines and end mid-line', () => {
    const lines = highlightPython('"""Doc\nmore text\nlast""" + x\ny = 1')
    expect(lines[0][0]).toEqual({ text: '"""Doc', kind: 'string' })
    expect(lines[1]).toEqual([{ text: 'more text', kind: 'string' }])
    expect(lines[2][0]).toEqual({ text: 'last"""', kind: 'string' })
    expect(lines[2].some((t) => t.text.includes('x') && t.kind === 'plain')).toBe(true)
    expect(lines[3][0]).toMatchObject({ kind: 'plain' }) // back to code after the docstring ("y " merged)
    expect(lines[3][0].text.startsWith('y')).toBe(true)
    expect(lines[3].find((t) => t.kind === 'number')?.text).toBe('1')
  })

  it('decorators and numbers inside identifiers are not numbers', () => {
    expect(first('@staticmethod')[0]).toEqual({ text: '@staticmethod', kind: 'decorator' })
    expect(first('ema_20 = 5').filter((t) => t.kind === 'number').map((t) => t.text)).toEqual(['5'])
    expect(first('a.b2 = 0x1F').filter((t) => t.kind === 'number').map((t) => t.text)).toEqual(['0x1F'])
  })

  it('one token array per line and text round-trips exactly', () => {
    const src = 'import numpy as np\n\nPARAMS = {"length": {"default": 20}}\n'
    const lines = highlightPython(src)
    expect(lines).toHaveLength(src.split('\n').length)
    expect(lines.map((l) => l.map((t) => t.text).join('')).join('\n')).toBe(src)
    expect(lines[0][0]).toEqual({ text: 'import', kind: 'keyword' })
  })

  it('round-trips the real example scripts byte for byte', async () => {
    const { readFileSync } = await import('node:fs')
    const { join } = await import('node:path')
    for (const f of ['ema.py', 'fvg.py', 'sessions_sweeps.py', 'rsi.py']) {
      const src = readFileSync(join(process.cwd(), 'indicators', f), 'utf8')
      expect(highlightPython(src).map((l) => l.map((t) => t.text).join('')).join('\n')).toBe(src)
    }
  })
})
